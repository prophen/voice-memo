@preconcurrency import WebRTC

@MainActor
class PipPeer {
    enum Failure: Error { case setup, timeout, send }

    let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
    let factory: RTCPeerConnectionFactory
    let client = Events()
    let caller: RTCPeerConnection
    let events: RTCDataChannel
    let microphone: RTCAudioTrack
    private var closed = false

    init() throws {
        let audio = RTCAudioSession.sharedInstance()
        audio.useManualAudio = true
        audio.isAudioEnabled = false
        factory = RTCPeerConnectionFactory()
        let config = RTCConfiguration()
        config.sdpSemantics = .unifiedPlan
        guard let caller = factory.peerConnection(with: config, constraints: constraints, delegate: client),
              let channel = caller.dataChannel(forLabel: "oai-events", configuration: RTCDataChannelConfiguration())
        else { throw Failure.setup }
        self.caller = caller
        events = channel
        events.delegate = client
        microphone = factory.audioTrack(withTrackId: UUID().uuidString)
        microphone.isEnabled = false
        guard caller.add(microphone, streamIds: ["pip"]) != nil else {
            caller.close()
            throw Failure.setup
        }
    }

    func setMicrophone(_ enabled: Bool) {
        guard !closed else { return }
        microphone.isEnabled = enabled
    }

    func makeOffer() async throws -> String {
        let offer = try await caller.offer(for: constraints)
        try await caller.setLocalDescription(offer)
        try await wait { caller.iceGatheringState == .complete }
        guard let sdp = caller.localDescription?.sdp else { throw Failure.setup }
        return sdp
    }

    func accept(_ sdp: String) async throws {
        try await caller.setRemoteDescription(RTCSessionDescription(type: .answer, sdp: sdp))
        try await wait { events.readyState == .open }
    }

    func wait(until ready: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(10)
        while !ready() {
            guard ContinuousClock.now < deadline else { throw Failure.timeout }
            try await Task.sleep(for: .milliseconds(20))
        }
        try Task.checkCancellation()
    }

    func send(_ text: String, on channel: RTCDataChannel?) throws {
        guard channel?.sendData(RTCDataBuffer(data: Data(text.utf8), isBinary: false)) == true
        else { throw Failure.send }
    }

    func close() {
        guard !closed else { return }
        closed = true
        microphone.isEnabled = false
        RTCAudioSession.sharedInstance().isAudioEnabled = false
        client.receive = nil
        client.closed = nil
        events.close()
        caller.close()
    }
}

final class Events: NSObject, RTCPeerConnectionDelegate, RTCDataChannelDelegate, @unchecked Sendable {
    @MainActor private(set) var channel: RTCDataChannel?
    @MainActor var receive: ((Data) -> Void)?
    @MainActor var closed: (() -> Void)?

    func peerConnection(_ peer: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {
        dataChannel.delegate = self
        DispatchQueue.main.async { self.channel = dataChannel }
    }

    func dataChannel(_ channel: RTCDataChannel, didReceiveMessageWith buffer: RTCDataBuffer) {
        guard !buffer.isBinary else { return }
        let data = buffer.data
        DispatchQueue.main.async { self.receive?(data) }
    }

    func dataChannelDidChangeState(_ channel: RTCDataChannel) {
        if channel.readyState == .closed {
            DispatchQueue.main.async { self.closed?() }
        }
    }

    func peerConnection(_ peer: RTCPeerConnection, didChange state: RTCIceGatheringState) {}
    func peerConnection(_ peer: RTCPeerConnection, didChange state: RTCSignalingState) {}
    func peerConnection(_ peer: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
    func peerConnection(_ peer: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    func peerConnectionShouldNegotiate(_ peer: RTCPeerConnection) {}
    func peerConnection(_ peer: RTCPeerConnection, didChange state: RTCIceConnectionState) {
        if state == .failed || state == .disconnected || state == .closed {
            DispatchQueue.main.async { self.closed?() }
        }
    }
    func peerConnection(_ peer: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {}
    func peerConnection(_ peer: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
}
