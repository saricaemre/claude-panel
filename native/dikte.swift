// Sesli dikte yardımcısı: Apple'ın cihaz üstü dikte motoru (Speech → SpeechAnalyzer + DictationTranscriber, macOS 26+).
// Ses ağdan geçmez; dil modeli yoksa sistem bir kez indirir.
//
//   dikte --locales            → {"type":"locales","supported":[…],"installed":[…]} ve çıkar
//   dikte --locale tr-TR [--words "Claude,Octopus"]
//        stdin:  ham PCM, 16 kHz, tek kanal, Int16 little-endian (arayüzün mikrofonundan, ana süreç aktarır)
//        stdout: satır başına bir JSON
//          {"type":"download","progress":0.4}                 dil modeli iniyor
//          {"type":"ready","locale":"tr-TR","version":1}
//          {"type":"text","final":"…","volatile":"…"}         kesinleşen metin + henüz kesinleşmeyen kuyruk
//          {"type":"done","text":"…"}                         stdin kapandı, metin bitti
//          {"type":"error","code":"…","message":"…"}
//        stdin kapanınca son metni verip çıkar; SIGTERM ile hemen çıkar (iptal).
import AVFoundation
import Foundation
import Speech

let helperVersion = 1 // dikte.js → HELPER_VERSION ile aynı; eski ikili "ready"den tanınıp yeniden derlenir

let out = FileHandle.standardOutput
func emit(_ obj: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: obj), var line = String(data: data, encoding: .utf8) else { return }
  line += "\n"
  out.write(line.data(using: .utf8)!)
}
func fail(_ code: String, _ message: String) -> Never {
  emit(["type": "error", "code": code, "message": message])
  exit(1)
}

func arg(_ name: String) -> String? {
  let a = CommandLine.arguments
  guard let i = a.firstIndex(of: name), i + 1 < a.count else { return nil }
  return a[i + 1]
}

let inputFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true)!

// stdin'i ayrı bir iş parçacığında okuyup 0,1 sn'lik tamponlar hâlinde akışa verir
func stdinBuffers() -> AsyncStream<AVAudioPCMBuffer> {
  AsyncStream { cont in
    Thread {
      let chunk = 3200 // 0,1 sn
      var pending = Data()
      var buf = [UInt8](repeating: 0, count: 16384)
      func flush(_ d: Data) {
        let frames = d.count / 2
        guard frames > 0, let pcm = AVAudioPCMBuffer(pcmFormat: inputFormat, frameCapacity: AVAudioFrameCount(frames)) else { return }
        pcm.frameLength = AVAudioFrameCount(frames)
        _ = d.withUnsafeBytes { raw in memcpy(pcm.int16ChannelData![0], raw.baseAddress!, frames * 2) }
        cont.yield(pcm)
      }
      while true {
        let n = read(0, &buf, buf.count)
        if n <= 0 { break }
        pending.append(buf, count: n)
        while pending.count >= chunk {
          flush(pending.prefix(chunk))
          pending.removeFirst(chunk)
        }
      }
      if pending.count >= 2 { flush(pending.prefix(pending.count & ~1)) }
      cont.finish()
    }.start()
  }
}

@main struct Dikte {
  static func main() async {
    signal(SIGPIPE, SIG_IGN)
    if CommandLine.arguments.contains("--locales") {
      let sup = await DictationTranscriber.supportedLocales.map { $0.identifier(.bcp47) }.sorted()
      let inst = await DictationTranscriber.installedLocales.map { $0.identifier(.bcp47) }.sorted()
      emit(["type": "locales", "supported": sup, "installed": inst, "version": helperVersion])
      exit(0)
    }

    let wanted = Locale(identifier: arg("--locale") ?? Locale.current.identifier(.bcp47))
    guard let locale = await DictationTranscriber.supportedLocale(equivalentTo: wanted) else {
      fail("unsupported", "Bu dil cihaz üstü dikteyle desteklenmiyor: \(wanted.identifier(.bcp47))")
    }
    let transcriber = DictationTranscriber(locale: locale, contentHints: [],
                                           transcriptionOptions: [.punctuation],
                                           reportingOptions: [.volatileResults, .frequentFinalization],
                                           attributeOptions: [])
    do {
      if let req = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
        emit(["type": "download", "progress": 0])
        let timer = Task {
          while !Task.isCancelled {
            emit(["type": "download", "progress": req.progress.fractionCompleted])
            try? await Task.sleep(for: .milliseconds(500))
          }
        }
        try await req.downloadAndInstall()
        timer.cancel()
      }
    } catch {
      fail("download", "Dil modeli indirilemedi: \(error.localizedDescription)")
    }

    guard let analyzerFormat = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else {
      fail("format", "Uygun ses biçimi bulunamadı")
    }
    let converter = analyzerFormat == inputFormat ? nil : AVAudioConverter(from: inputFormat, to: analyzerFormat)

    let context = AnalysisContext()
    let words = (arg("--words") ?? "").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    if !words.isEmpty { context.contextualStrings[.general] = words }

    let (inputs, feed) = AsyncStream.makeStream(of: AnalyzerInput.self)
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    do {
      try await analyzer.setContext(context)
      try await analyzer.start(inputSequence: inputs)
    } catch {
      fail("start", "Dikte başlatılamadı: \(error.localizedDescription)")
    }
    emit(["type": "ready", "locale": locale.identifier(.bcp47), "version": helperVersion])

    var finalText = ""
    let reader = Task {
      var volatile = ""
      for try await r in transcriber.results {
        let t = String(r.text.characters)
        if r.resultsFinalizationTime >= r.range.end { finalText += t; volatile = "" } else { volatile = t }
        emit(["type": "text", "final": finalText, "volatile": volatile])
      }
    }

    for await pcm in stdinBuffers() {
      var buf = pcm
      if let converter {
        let cap = AVAudioFrameCount(Double(pcm.frameLength) * analyzerFormat.sampleRate / inputFormat.sampleRate) + 16
        guard let conv = AVAudioPCMBuffer(pcmFormat: analyzerFormat, frameCapacity: cap) else { continue }
        var given = false
        var err: NSError?
        converter.convert(to: conv, error: &err) { _, status in
          if given { status.pointee = .noDataNow; return nil }
          given = true; status.pointee = .haveData; return pcm
        }
        if err != nil { continue }
        buf = conv
      }
      feed.yield(AnalyzerInput(buffer: buf))
    }
    feed.finish()
    do {
      try await analyzer.finalizeAndFinishThroughEndOfInput()
      try await reader.value
    } catch {
      fail("transcribe", "Dikte tamamlanamadı: \(error.localizedDescription)")
    }
    emit(["type": "done", "text": finalText.trimmingCharacters(in: .whitespacesAndNewlines)])
    exit(0)
  }
}
