import Foundation

// What belayd says about importing from Paradev and about a workspace's dev ports (protocol `migrate.ts`: ParadevImport, PortEntry),
// hand-mirrored like the other DTOs until codegen exists (ADR 0001). Foundation only. belayd reads, decides and stops processes;
// this holds what it said and words it.

struct ImportedPortEntry: Decodable, Equatable { let port: Int; let label: String }
struct EnvAliasEntry: Decodable, Equatable { let name: String; let becomes: String }

/// What belayd read from `.paradev/` or `.superset/`. Nothing in it has run, and nothing is stored until you press Import.
struct ImportPreviewEntry: Decodable, Equatable {
    let found: Bool
    let sources: [String]
    let scripts: ProjectScriptsDTO
    let ports: [ImportedPortEntry]
    let hash: String
    let envVars: [EnvAliasEntry]
    let notes: [String]

    /// The scripts that would be imported, with what each is for.
    var scriptRows: [(name: String, text: String)] {
        [("install", scripts.install), ("setup", scripts.setup), ("run", scripts.run), ("teardown", scripts.teardown)].filter { !$0.1.isEmpty }
    }
}

/// A TCP port one of a workspace's processes is listening on.
struct PortEntry: Decodable, Identifiable, Equatable {
    var id: String { "\(pid):\(port)" }
    let port: Int
    let pid: Int
    let process: String
    let address: String
    let label: String
    let url: String
}

enum MigrateLogic {
    /// "Frontend" for a labelled port, else the program's name.
    static func name(_ p: PortEntry) -> String { p.label.isEmpty ? (p.process.isEmpty ? "unknown program" : p.process) : p.label }

    /// Only a plain http address on this Mac may be opened from a port row, whatever belayd sent.
    static func safeURL(_ p: PortEntry) -> URL? {
        guard p.url == "http://localhost:\(p.port)", (1...65535).contains(p.port) else { return nil }
        return URL(string: p.url)
    }

    /// One line for what an import would change, for the button's neighbour: "3 scripts, 2 ports".
    static func summary(_ i: ImportPreviewEntry) -> String {
        let s = i.scriptRows.count, p = i.ports.count
        var parts: [String] = []
        if s > 0 { parts.append("\(s) \(s == 1 ? "script" : "scripts")") }
        if p > 0 { parts.append("\(p) \(p == 1 ? "port" : "ports")") }
        return parts.isEmpty ? "nothing to import" : parts.joined(separator: ", ")
    }
}
