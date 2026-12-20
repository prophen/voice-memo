import Foundation
import Security

@main struct UploadTrustChecks {
    static func main() throws {
        let directory = URL(fileURLWithPath: CommandLine.arguments[1])
        func fixture(_ name: String) throws -> Data {
            try Data(contentsOf: directory.appendingPathComponent(name + ".der"))
        }
        let anchor = try fixture("anchor")
        let server = SecCertificateCreateWithData(nil, try fixture("server") as CFData)!
        let host = "192.168.1.20"
        let origin = "https://" + host + ":8443"
        let delegate = try UploadTrust(origin: origin, authority: anchor)
        let other = try UploadTrust(origin: origin, authority: fixture("other"))
        let wrongIP = try UploadTrust(origin: "https://192.168.1.21:8443", authority: anchor)

        func trust(days: Int = 0) -> SecTrust {
            var result: SecTrust?
            let policy = SecPolicyCreateSSL(true, nil)
            precondition(SecTrustCreateWithCertificates(server, policy, &result) == errSecSuccess)
            let trust = result!
            precondition(SecTrustSetNetworkFetchAllowed(trust, false) == errSecSuccess)
            let date = Date(timeIntervalSinceNow: Double(days * 86400))
            precondition(SecTrustSetVerifyDate(trust, date as CFDate) == errSecSuccess)
            return trust
        }
        precondition(delegate.accepts(trust()))
        precondition(!other.accepts(trust()))
        precondition(!wrongIP.accepts(trust()))
        precondition(!delegate.accepts(trust(days: 2)))
        precondition(!delegate.accepts(trust(days: -1)))
        func space(_ ip: String, _ port: Int, _ scheme: String) -> URLProtectionSpace {
            URLProtectionSpace(host: ip, port: port, protocol: scheme, realm: nil,
                               authenticationMethod: NSURLAuthenticationMethodServerTrust)
        }
        precondition(delegate.matches(space(host, 8443, "https")))
        precondition(!delegate.matches(space(host, 443, "https")))
        precondition(!delegate.matches(space("192.168.1.21", 8443, "https")))
        precondition(!delegate.matches(space(host, 8443, "http")))
        print("Offline upload trust checks passed")
    }
}
