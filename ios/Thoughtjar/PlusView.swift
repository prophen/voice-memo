import SwiftUI
import StoreKit
import ThoughtjarCore

@MainActor @Observable final class PlusStore {
    static let productID = "app.thoughtjar.ios.plus.monthly"
    private(set) var plan: APIClient.Plan?
    private(set) var product: Product?
    private(set) var working = false
    var message: String?

    func reset() {
        plan = nil
        message = nil
        working = false
    }

    // Start listening before a purchase can begin, including Ask to Buy
    // approvals that arrive after relaunch or an account switch.
    func listen(model: AppModel) async {
        guard let owner = model.account?.id else { return }
        for await update in StoreKit.Transaction.updates {
            guard model.account?.id == owner, !Task.isCancelled else { return }
            do {
                try await deliver(update, model: model, owner: owner)
            } catch {
                if model.account?.id == owner { message = error.localizedDescription }
            }
        }
    }

    func refresh(model: AppModel, restore: Bool = false) async {
        guard let api = model.api, let owner = model.account?.id else { return }
        do {
            if restore { try await AppStore.sync() }
            guard owner == model.account?.id else { return }
            let current = try await api.plan()
            guard owner == model.account?.id else { return }
            plan = current
            if let latest = await StoreKit.Transaction.latest(for: Self.productID) {
                if case .verified(let transaction) = latest,
                   transaction.appAccountToken != current.accountToken, !restore {
                    return
                }
                try await deliver(latest, model: model, owner: owner)
            }
            if restore && owner == model.account?.id {
                message = plan?.plus == true ? "Thoughtjar Plus restored." : "No active subscription found."
            }
        } catch {
            if owner == model.account?.id && !Task.isCancelled { message = error.localizedDescription }
        }
    }

    func loadProduct() async {
        do {
            product = try await Product.products(for: [Self.productID]).first
            if product == nil { message = "Plus is unavailable in this storefront right now." }
        } catch {
            message = error.localizedDescription
        }
    }

    func purchase(model: AppModel) async {
        guard let product, let plan, !plan.plus, !working, let owner = model.account?.id else { return }
        message = nil
        working = true
        defer { if owner == model.account?.id { working = false } }
        do {
            let result = try await product.purchase(options: [.appAccountToken(plan.accountToken)])
            guard model.account?.id == owner else { return }
            switch result {
            case .success(let verification):
                try await deliver(verification, model: model, owner: owner)
            case .pending:
                message = "Your purchase is awaiting approval."
            case .userCancelled:
                break
            @unknown default:
                message = "Check your subscription with Restore Purchases."
            }
        } catch {
            if owner == model.account?.id { message = error.localizedDescription }
        }
    }

    private func deliver(_ result: VerificationResult<StoreKit.Transaction>, model: AppModel, owner: String) async throws {
        guard owner == model.account?.id, let api = model.api else { return }
        guard case .verified(let transaction) = result, transaction.productID == Self.productID else {
            throw APIError(status: 400, message: "Apple could not verify the subscription.")
        }
        guard transaction.environment == .production || transaction.environment == .sandbox else {
            throw APIError(status: 400, message: "Use an App Store or TestFlight build.")
        }
        let updated = try await api.verifyPurchase(transactionID: String(transaction.id),
                                                   environment: transaction.environment == .sandbox ? "Sandbox" : "Production")
        guard owner == model.account?.id else { return }
        plan = updated
        message = nil
        await transaction.finish()
    }
}

struct PlusView: View {
    let model: AppModel
    private var store: PlusStore { model.plusStore }
    @State private var restoring = false

    var body: some View {
        List {
            Section {
                if let plan = store.plan {
                    Label(plan.plus ? "Thoughtjar Plus" : "Free", systemImage: "waveform")
                        .font(JarStyle.heading())
                    let used = Double(plan.usedMilliseconds) / 60_000
                    ProgressView(value: min(used, Double(plan.minutes)), total: Double(plan.minutes)) {
                        Text("\(used, specifier: "%.1f") of \(plan.minutes) transcription minutes")
                    }
                    ProgressView(value: Double(min(plan.questions, plan.usedQuestions)), total: Double(plan.questions)) {
                        Text("\(plan.usedQuestions) of \(plan.questions) Pip questions")
                    }
                } else {
                    Button("Load account usage") { Task { await store.refresh(model: model) } }
                }
            } footer: {
                Text("Usage resets on the first of each month at midnight UTC. Recording, playback and export are free.")
            }
            if store.plan?.plus != true {
                Section("Thoughtjar Plus") {
                    Text("300 transcription minutes and 100 Pip questions each month, plus new drafts and Morning Rewind.")
                    Text("Free includes 30 transcription minutes and 5 Pip questions per month. AI features require OpenAI permission.")
                    if let product = store.product {
                        Button {
                            Task { await store.purchase(model: model) }
                        } label: {
                            Text("Subscribe for \(product.displayPrice) per month")
                                .fontWeight(.semibold)
                                .foregroundStyle(JarStyle.page)
                                .frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(JarStyle.link)
                        .disabled(store.plan == nil || store.working || restoring)
                    } else {
                        Button("Load monthly price") { Task { await store.loadProduct() } }
                    }
                    Text("Renews automatically each month until canceled. Apple bills your Apple Account. Cancel at least 24 hours before renewal in Subscriptions.")
                        .font(.footnote)
                }
            }
            Section {
                if let message = store.message { Text(message).accessibilityLabel(message) }
                Button(restoring ? "Restoring…" : "Restore Purchases") {
                    restoring = true
                    Task {
                        await store.refresh(model: model, restore: true)
                        restoring = false
                    }
                }.disabled(restoring || store.working)
                Link("Manage Subscription", destination: URL(string: "https://apps.apple.com/account/subscriptions")!)
                Link("Privacy Policy", destination: URL(string: "https://thoughtjar.app/privacy")!)
                Link("Terms of Use", destination: URL(string: "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/")!)
            }
        }
        .navigationTitle("Plan and usage")
        .task {
            await store.refresh(model: model)
            if store.plan?.plus != true { await store.loadProduct() }
        }
    }
}
