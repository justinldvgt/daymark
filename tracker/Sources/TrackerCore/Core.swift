import Foundation

public enum Mode: String, Codable, CaseIterable { case auto, work, leisure }

public struct Event: Codable, Equatable {
    public let t: Int64
    public let mode: Mode
    public let project: String?
    public init(t: Int64, mode: Mode, project: String?) { self.t = t; self.mode = mode; self.project = project }
}

public struct Project: Codable, Equatable { public let id: String; public let name: String }

public struct Config: Codable, Equatable {
    public var server = "http://localhost:4700"
    public var key = ""
    public var mode = Mode.auto
    public var project: String?
    public var projects: [Project] = []
    public init() {}
}

/// Plain http would expose the key, so it is only allowed to this computer.
public func serverURL(_ text: String) -> URL? {
    let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let url = URL(string: text), let host = url.host?.lowercased(), !host.isEmpty else { return nil }
    let local = ["localhost", "127.0.0.1", "::1", "[::1]"].contains(host)
    return url.scheme == "https" || (url.scheme == "http" && local) ? url : nil
}

/// Decides whether there was input since the previous look.
public struct Detector {
    private var lastLook: Double
    private var lastInput = 0.0
    public init(start: Double) { lastLook = start }

    /// Times are seconds since 1970. Returns the moment of new input, if any.
    public mutating func look(now: Double, idle: Double) -> Int64? {
        defer { lastLook = now }
        let input = now - idle
        guard idle >= 0, input > lastLook, input > lastInput else { return nil }
        lastInput = input
        return Int64(input * 1000)
    }
}

/// Files in one private folder. Events stay here until the server has them.
public final class Storage {
    private let folder: URL
    public private(set) var queue: [Event]

    public init(folder: URL) throws {
        self.folder = folder
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        queue = Self.read([Event].self, folder.appendingPathComponent("queue.json")) ?? []
    }

    private static func read<T: Decodable>(_ type: T.Type, _ url: URL) -> T? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        if let value = try? JSONDecoder().decode(type, from: data) { return value }
        // Set an unreadable file aside rather than overwriting it.
        try? FileManager.default.moveItem(at: url, to: url.appendingPathExtension("damaged-\(Int(Date().timeIntervalSince1970))"))
        return nil
    }
    private func write<T: Encodable>(_ value: T, _ name: String) throws {
        let url = folder.appendingPathComponent(name)
        try JSONEncoder().encode(value).write(to: url, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
    }

    public func loadConfig() -> Config { Self.read(Config.self, folder.appendingPathComponent("config.json")) ?? Config() }
    public func save(_ config: Config) throws { try write(config, "config.json") }
    public func add(_ event: Event) throws { queue.append(event); try write(queue, "queue.json") }
    public func removeFirst(_ count: Int) throws { queue.removeFirst(min(count, queue.count)); try write(queue, "queue.json") }
}

public struct Status: Decodable {
    public let device: String
    public let workMs: Double
    public let leisureMs: Double
    public let active: Bool
    public let projects: [Project]
}

public enum APIError: Error { case badKey, server(Int), address }

/// Talks to the server. Redirects are refused so the key never goes elsewhere.
public final class API: NSObject, URLSessionTaskDelegate {
    private lazy var session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 15
        return URLSession(configuration: c, delegate: self, delegateQueue: nil)
    }()

    public func urlSession(_ s: URLSession, task: URLSessionTask, willPerformHTTPRedirection r: HTTPURLResponse,
                           newRequest: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }

    private func send(_ path: String, _ config: Config, body: Data? = nil) async throws -> Data {
        guard let base = serverURL(config.server) else { throw APIError.address }
        var request = URLRequest(url: base.appendingPathComponent(path))
        request.setValue("Bearer \(config.key)", forHTTPHeaderField: "Authorization")
        if let body {
            request.httpMethod = "POST"
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await session.data(for: request)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        if code == 401 { throw APIError.badKey }
        guard code == 200 else { throw APIError.server(code) }
        return data
    }

    private struct Receipt: Decodable { let accepted: Int }
    public func upload(_ events: [Event], _ config: Config) async throws {
        // Decoding the receipt makes sure it was Daymark that answered.
        _ = try JSONDecoder().decode(Receipt.self, from: try await send("api/events", config, body: try JSONEncoder().encode(["events": events])))
    }
    public func status(_ config: Config) async throws -> Status {
        try JSONDecoder().decode(Status.self, from: try await send("api/tracker", config))
    }
}
