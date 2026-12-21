#if DEBUG
import Foundation
import ThoughtjarCore

private let origin = "https://192.168.1.20:8443"

private final class UploadFixture: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        let url = request.url!
        let body: String
        switch (request.httpMethod, url.absoluteString) {
        case ("POST", origin + "/api/mobile/v1/uploads"):
            let host = request.value(forHTTPHeaderField: "Authorization") == "Bearer wrong"
                ? "https://storage.invalid" : origin
            body = #"{"memoId":"fixture","url":"\#(host)/put/opaque"}"#
        case ("PUT", origin + "/put/opaque") where request.value(forHTTPHeaderField: "Authorization") == nil:
            body = ""
        case ("GET", origin + "/api/mobile/v1/session"):
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            return
        default:
            client?.urlProtocol(self, didFailWithError: URLError(.badURL))
            return
        }
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

@MainActor func localUploadChecks() async throws {
    for invalid in ["", "https://thoughtjar.app", "http://10.0.0.1", "https://172.32.0.1",
                    origin + "/path", origin + "?query", "https://user@10.0.0.1"] {
        do {
            _ = try APIClient.localUploadTest(origin: invalid, configuration: .ephemeral)
            throw CheckFailure("Accepted invalid test origin")
        } catch let error as URLError where error.code == .badURL {}
    }
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [UploadFixture.self]
    let api = try APIClient.localUploadTest(origin: origin, configuration: config)
    do {
        _ = try await api.account()
        throw CheckFailure("Expected offline failure")
    } catch let error as URLError where error.code == .notConnectedToInternet {}

    let recording = LocalRecording(ownerID: "synthetic", server: origin)
    api.token = "wrong"
    api.processingAllowed = true
    do {
        _ = try await api.presign(recording, size: 5)
        throw CheckFailure("Accepted off-origin presign")
    } catch let error as APIError where error.status == 0 {}

    let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: file) }
    try Data("audio".utf8).write(to: file)
    api.token = "fixture"
    api.processingAllowed = true
    let upload = try await api.presign(recording, size: 5)
    try await api.upload(file: file, format: .m4a, to: upload.url)
    for pause in [false, true] {
        api.pauseNextUpload = pause
        for wrong in ["http://192.168.1.20:8443", "https://192.168.1.20:8444",
                      "https://192.168.1.21:8443", "https://user@192.168.1.20:8443"] {
            do {
                try await api.upload(file: file, format: .m4a, to: URL(string: wrong + "/put/opaque")!)
                throw CheckFailure("Accepted unexpected destination")
            } catch let error as APIError where error.status == 0 {}
        }
        try check(api.pauseNextUpload == pause)
    }
}
#endif
