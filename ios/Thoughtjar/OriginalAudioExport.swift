import SwiftUI
import ThoughtjarCore
import UniformTypeIdentifiers

private struct AudioDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.data] }
    let original: OriginalAudio

    init(_ original: OriginalAudio) { self.original = original }
    init(configuration: ReadConfiguration) throws { throw CocoaError(.fileReadUnsupportedScheme) }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        let wrapper = FileWrapper(regularFileWithContents: original.data)
        wrapper.preferredFilename = original.filename
        return wrapper
    }
}

struct OriginalAudioExport: View {
    let id: UUID
    let model: AppModel
    let session: UUID
    @State private var export = AudioExport()
    @State private var saveFailed = false

    private var localFile: URL? {
        guard let item = model.recordings.first(where: { $0.id == id }),
              let url = model.playbackURL(for: item), FileManager.default.fileExists(atPath: url.path) else { return nil }
        return url
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if export.loading {
                HStack {
                    ProgressView()
                    Text("Downloading original…")
                    Button("Cancel") { export.cancel() }.frame(minHeight: 44)
                }
            } else if let localFile {
                ShareLink(item: localFile) { Label("Export audio", systemImage: "square.and.arrow.up") }
                    .frame(minHeight: 44)
            } else if let api = model.api, model.account != nil {
                if export.failed || saveFailed {
                    Text("Couldn’t save the original audio. Try again.").foregroundStyle(JarStyle.muted)
                }
                Button {
                    saveFailed = false
                    export.start(session: session, currentSession: { model.audioSessionID },
                                 download: { try await api.originalAudio(id: id) },
                                 onFailure: model.handleAuthorization)
                } label: {
                    Label("Save original audio to Files", systemImage: "square.and.arrow.down")
                        .frame(minHeight: 44)
                }.disabled(model.busy || export.file != nil)
            }
        }
        .font(JarStyle.body(15, relativeTo: .subheadline))
        .fileExporter(isPresented: Binding(get: { export.file != nil && session == model.audioSessionID },
                                           set: { if !$0 { export.cancel() } }),
                      document: export.file.map(AudioDocument.init), contentType: .data,
                      defaultFilename: export.file?.filename) { result in
            if case .failure(let error) = result, (error as? CocoaError)?.code != .userCancelled {
                saveFailed = true
            }
        }
        .onDisappear { export.cancel() }
    }
}
