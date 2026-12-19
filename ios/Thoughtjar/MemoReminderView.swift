import SwiftUI
import ThoughtjarCore
import UniformTypeIdentifiers

private struct CalendarFile: Transferable {
    let suggestion: ReminderSuggestion
    let title: String
    let date: Date

    static var transferRepresentation: some TransferRepresentation {
        DataRepresentation(exportedContentType: UTType(filenameExtension: "ics") ?? .data) { (file: CalendarFile) in
            file.suggestion.calendarFile(title: file.title, start: file.date)
        }
        .suggestedFileName("memo-reminder.ics")
    }
}

struct MemoReminderView: View {
    let id: UUID
    let model: AppModel
    @State private var suggestion: ReminderSuggestion?
    @State private var title = ""
    @State private var start: Date?
    @State private var pickingDate = false
    @State private var loading = false
    @State private var failure: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Calendar reminder").font(JarStyle.heading(17, relativeTo: .headline))
            if let suggestion {
                TextField("Reminder title", text: $title, axis: .vertical)
                    .textFieldStyle(.roundedBorder)
                Text(verbatim: suggestion.description).textSelection(.enabled)
                if let quote = suggestion.suggestedTime {
                    Text("You mentioned: “\(quote)”").foregroundStyle(JarStyle.muted)
                }
                Button {
                    pickingDate = true
                } label: {
                    Label(start?.formatted(date: .abbreviated, time: .shortened) ?? "Choose date and time",
                          systemImage: "calendar").frame(minHeight: 44)
                }
                .sheet(isPresented: $pickingDate) {
                    ReminderDatePicker(date: start ?? Date.now.addingTimeInterval(3600)) { start = $0 }
                }
                if let start {
                    let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
                    ShareLink(item: CalendarFile(suggestion: suggestion, title: trimmed, date: start),
                              preview: SharePreview(trimmed)) {
                        Label("Share calendar file", systemImage: "square.and.arrow.up").frame(minHeight: 44)
                    }
                    .disabled(trimmed.isEmpty)
                    Text("Import the .ics file into your calendar for a 30-minute event with an alert 10 minutes before.")
                        .foregroundStyle(JarStyle.muted)
                }
            } else if loading {
                ProgressView("Suggesting a reminder…")
            } else {
                if let failure { Text(failure).foregroundStyle(JarStyle.muted) }
                Button(failure == nil ? "Turn into a reminder" : "Try again") { loading = true }
                    .frame(minHeight: 44)
            }
        }
        .font(JarStyle.body(16)).jarCard()
        .task(id: loading) {
            guard loading else { return }
            defer { loading = false }
            guard let owner = model.account?.id, let api = model.api else { return }
            do {
                let result = try await api.reminder(id: id)
                guard !Task.isCancelled, model.account?.id == owner else { return }
                title = result.title
                suggestion = result
            } catch {
                guard !Task.isCancelled, model.account?.id == owner else { return }
                model.handleAuthorization(error)
                failure = "Couldn’t suggest a reminder. \(error.localizedDescription)"
            }
        }
    }
}

private struct ReminderDatePicker: View {
    @State var date: Date
    let select: (Date) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            DatePicker("Local date and time", selection: $date, displayedComponents: [.date, .hourAndMinute])
                .datePickerStyle(.graphical).padding()
                .navigationTitle("Reminder time").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Done") {
                            if let minute = Calendar.current.dateInterval(of: .minute, for: date) {
                                select(minute.start)
                                dismiss()
                            }
                        }
                    }
                }
        }
    }
}
