import AppKit
import Foundation

// The desktop host sends a UTF-8 JSON request on stdin followed by pause/resume/stop
// commands. The engine reports actual UTF-16 word boundaries (never the reply itself).
func emit(_ object: [String: Any]) {
    guard let line = try? JSONSerialization.data(withJSONObject: object) else { return }
    FileHandle.standardOutput.write(line)
    FileHandle.standardOutput.write(Data([10]))
}
class SpeechRunner: NSObject, NSSpeechSynthesizerDelegate {
    let synth: NSSpeechSynthesizer
    init?(voice: NSSpeechSynthesizer.VoiceName?) {
        guard let synth = NSSpeechSynthesizer(voice: voice) else { return nil }
        self.synth = synth
        super.init()
        synth.delegate = self
    }
    func speechSynthesizer(_ sender: NSSpeechSynthesizer, willSpeakWord characterRange: NSRange, of string: String) {
        emit(["type": "word", "start": characterRange.location, "length": characterRange.length])
    }
    func speechSynthesizer(_ sender: NSSpeechSynthesizer, didFinishSpeaking finishedSpeaking: Bool) {
        emit(["type": "done", "completed": finishedSpeaking])
        exit(finishedSpeaking ? 0 : 2)
    }
}
guard let line = readLine(), let data = line.data(using: .utf8),
      let request = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let text = request["text"] as? String, !text.isEmpty else { exit(1) }
let runner = SpeechRunner(voice: nil)
guard let runner = runner else { exit(1) }
if let rate = request["rate"] as? NSNumber {
    runner.synth.rate = Float(rate.doubleValue)
}
if !runner.synth.startSpeaking(text) { exit(1) }
emit(["type": "started"])
DispatchQueue.global(qos: .utility).async {
    while let command = readLine() {
        DispatchQueue.main.async {
            switch command {
            case "pause": runner.synth.pauseSpeaking(at: .immediateBoundary)
            case "resume": runner.synth.continueSpeaking()
            case "stop": runner.synth.stopSpeaking(at: .immediateBoundary)
            default: break
            }
        }
    }
}
RunLoop.main.run()
