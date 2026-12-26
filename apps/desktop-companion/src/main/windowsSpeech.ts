// Console.In is a synchronized TextReader in Windows PowerShell: its
// ReadLineAsync() implementation can block until the next stdin line.
// Read the underlying standard-input stream with a plain StreamReader so
// speech completion and pause/resume/stop remain independent of input.
export const WINDOWS_SPEECH_COMMAND_READER = `
$inputReader = New-Object System.IO.StreamReader([Console]::OpenStandardInput())
$inputTask = $inputReader.ReadLineAsync()
`;

export function buildWindowsSpeechScript(text: string, locale: string, windowsRate: number): string {
  const textBase64 = Buffer.from(text, "utf8").toString("base64");

  return `
Add-Type -AssemblyName System.Speech
$decoded = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${textBase64}'))
$locale = '${locale}'
$speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
$speaker.Rate = ${windowsRate}
$voice = $speaker.GetInstalledVoices() |
  ForEach-Object { $_.VoiceInfo } |
  Where-Object { $_.Culture.Name -eq $locale -or $_.Culture.Name -like ($locale.Split('-')[0] + '*') } |
  Select-Object -First 1
if ($voice) { $speaker.SelectVoice($voice.Name) }
$speaker.SpeakAsync($decoded)
${WINDOWS_SPEECH_COMMAND_READER}
while ($speaker.State -ne [System.Speech.Synthesis.SynthesizerState]::Ready) {
  if ($inputTask.IsCompleted) {
    $command = $inputTask.GetAwaiter().GetResult()
    if ($null -eq $command) { $speaker.SpeakAsyncCancelAll(); break }
    if ($command -eq 'pause') { $speaker.Pause() }
    elseif ($command -eq 'resume') { $speaker.Resume() }
    elseif ($command -eq 'stop') { $speaker.SpeakAsyncCancelAll(); break }
    $inputTask = $inputReader.ReadLineAsync()
  }
  Start-Sleep -Milliseconds 40
}
$speaker.Dispose()
$inputReader.Dispose()
`;
}
