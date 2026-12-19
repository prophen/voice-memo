import AVFoundation
import Observation
import ThoughtjarCore

@MainActor @Observable final class Recorder: NSObject, AVAudioRecorderDelegate {
    private(set) var isRecording = false
    private(set) var isFinalizing = false
    private(set) var startedAt: Date?
    private(set) var activeMicrophone: String?
    private(set) var feedback = RecordingFeedback()
    private var metering: Task<Void, Never>?
    var onSaved: (() -> Void)?
    var onError: ((String) -> Void)?
    private var audio: AVAudioRecorder?
    private var microphoneLease: MicrophoneCoordinator.Lease?
    private var current: LocalRecording?
    private var recordingInputIDs: Set<String> = []
    private let store: RecordingStore
    private var observers: [NSObjectProtocol] = []
    init(store: RecordingStore) {
        self.store = store
        super.init()
        for name in [AVAudioSession.interruptionNotification, AVAudioSession.routeChangeNotification, AVAudioSession.mediaServicesWereResetNotification] {
            observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] notification in
                let interruption = (notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue
                let unplugged = (notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt) == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue
                let reset = notification.name == AVAudioSession.mediaServicesWereResetNotification
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    if interruption || unplugged || reset { self.stop() }
                    self.updateActiveMicrophone()
                }
            })
        }
    }
    func start(ownerID: String, server: String) async throws {
        guard !isRecording, !isFinalizing else { return }
        microphoneLease = try await MicrophoneCoordinator.shared.start(.memo) {
            try await beginRecording(ownerID: ownerID, server: server)
        }
        updateActiveMicrophone()
    }
    private func beginRecording(ownerID: String, server: String) async throws {
        guard await AVAudioApplication.requestRecordPermission() else {
            throw APIError(status: 0, message: "Allow microphone access in Settings to record a thought.")
        }
        try Task.checkCancellation()
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothHFP])
        try session.setActive(true)
        do {
            let (item, recorder) = try store.startRecording(ownerID: ownerID, server: server) { url in
                let recorder = try AVAudioRecorder(url: url, settings: [
                    AVFormatIDKey: kAudioFormatMPEG4AAC,
                    AVSampleRateKey: 44_100,
                    AVNumberOfChannelsKey: 1,
                    AVEncoderBitRateKey: 64_000,
                    AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
                ])
                recorder.delegate = self
                recorder.isMeteringEnabled = true
                guard recorder.record(forDuration: Double(RecordingFeedback.limitSeconds)) else { throw APIError(status: 0, message: "The microphone could not start recording.") }
                return recorder
            }
            recordingInputIDs = Set(session.currentRoute.inputs.map(\.uid))
            current = item; audio = recorder; isRecording = true; startedAt = Date()
            metering = Task { [weak self] in
                while !Task.isCancelled {
                    do { try await Task.sleep(for: .milliseconds(100)) }
                    catch { return }
                    guard !Task.isCancelled, let self, let audio = self.audio else { return }
                    audio.updateMeters()
                    self.feedback.sample(averagePower: audio.averagePower(forChannel: 0), elapsed: audio.currentTime)
                }
            }
        } catch {
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
            throw error
        }
    }
    private func updateActiveMicrophone() {
        guard isRecording else { activeMicrophone = nil; return }
        // Report the actual input route, never an output device or a preferred input.
        let inputs = AVAudioSession.sharedInstance().currentRoute.inputs
        // Bluetooth disconnects may arrive with a reason other than oldDeviceUnavailable.
        // Bind each recording to its original input so a fallback cannot silently continue.
        guard Set(inputs.map(\.uid)) == recordingInputIDs else {
            stop()
            return
        }
        activeMicrophone = inputs.isEmpty ? nil : inputs.map { input in
            input.portType == .builtInMic ? "iPhone Microphone" : input.portName
        }.joined(separator: ", ")
    }
    func stop() {
        guard isRecording else { return }
        audio?.stop()
        finish()
    }
    private func finish() {
        guard let item = current, !isFinalizing else { return }
        metering?.cancel()
        metering = nil
        feedback = RecordingFeedback()
        isRecording = false; isFinalizing = true; current = nil; startedAt = nil
        activeMicrophone = nil
        recordingInputIDs = []
        audio = nil
        if let microphoneLease {
            MicrophoneCoordinator.shared.release(microphoneLease) {
                try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            }
            self.microphoneLease = nil
        }
        Task {
            defer { isFinalizing = false }
            do { try await recover(item); isFinalizing = false; onSaved?() }
            catch { onError?("The recording is still on this device, but could not be finalized: \(error.localizedDescription)") }
        }
    }
    func recover(_ item: LocalRecording) async throws {
        let asset = AVURLAsset(url: store.audioURL(item.id))
        let duration = try await asset.load(.duration).seconds
        guard duration.isFinite, duration > 0 else { throw APIError(status: 0, message: "No playable audio was found.") }
        var saved = item
        saved.durationMs = min(RecordingFeedback.limitSeconds * 1000, max(1, Int(duration * 1000)))
        saved.phase = .pending
        try store.save(saved)
    }
    nonisolated func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
        let identity = ObjectIdentifier(recorder)
        Task { @MainActor [weak self] in
            guard let self, let active = self.audio, ObjectIdentifier(active) == identity else { return }
            self.finish()
        }
    }
    nonisolated func audioRecorderEncodeErrorDidOccur(_ recorder: AVAudioRecorder, error: (any Error)?) {
        let identity = ObjectIdentifier(recorder)
        Task { @MainActor [weak self] in
            guard let self, let active = self.audio, ObjectIdentifier(active) == identity else { return }
            self.stop()
        }
    }
}
