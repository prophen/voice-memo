import { Link } from "./navigation";

export function PrivacyPolicy() {
  return (
    <main id="main" className="wrap page">
      <Link href="/">← Back to Thoughtjar</Link>
      <h1>Privacy policy</h1>
      <section className="panel detail-section">
        <h2>Your account and recordings</h2>
        <p>
          Thoughtjar uses Harakumo to manage your email and password, verify
          your email address, and help you reset your password. A browser cookie
          or a session token in the iPhone Keychain keeps you signed in. Signing
          out ends your sessions on all devices.
        </p>
        <p>
          When you stop recording, Thoughtjar automatically saves your audio.
          You can also upload an audio file. Harakumo stores the audio and the
          memo details in your account, including transcripts, summaries, and
          saved drafts.
        </p>
      </section>
      <section className="panel detail-section">
        <h2>Age assurance and private recordings</h2>
        <p>
          Where applicable law requires it, Thoughtjar requests an age range
          from the operating system. We do not request your birth date or
          identification. When a signal identifies a minor using an existing
          account, we keep the minimum age bracket and time of the observation
          with that account to apply the same protection on iPhone and the web.
          We do not send age ranges to AI providers or use them for advertising.
          Contact support for a correction or access review.
        </p>
        <p>
          Thoughtjar offers a limited private recording experience on iPhone for
          teens. These device-only recordings do not need an online account, are
          not uploaded or transcribed, and are kept separate from the synced
          library. If an age check is required but unavailable, online features
          remain paused. Known under-13 users cannot create a cloud account in
          the iPhone app; private existing data and account-deletion options
          remain available. Cloud processing for minors is not available in this
          release. New online signup checks adult eligibility; that choice is
          not sent to the authentication provider or used for advertising.
        </p>
        <p>
          Age restriction does not cancel Apple billing. Account deletion
          removes the stored age restriction along with your account data.
          Private device-only recordings can be removed directly on the device.
        </p>
      </section>
      <section className="panel detail-section">
        <h2>Transcription and AI features</h2>
        <p>
          The iPhone app saves recordings and imports on your device first.
          Before it uploads them for transcription or uses OpenAI features, it
          asks for permission. Allowing processing starts sync for pending and
          future recordings and imports. You can keep recording and playing
          local audio if you decline.
        </p>
        <p>
          To stop future uploads and OpenAI requests from this iPhone, open
          Account and choose Stop sharing with OpenAI. Your choice applies to
          this account on this device. Requests already sent may finish. Local
          copies and online memos remain until you remove them.
        </p>
        <p>
          Thoughtjar sends your audio to OpenAI to create a transcript and uses
          the transcript to generate a title and summary. When you ask Pip a
          question, request a recap or reminder, or create a draft, OpenAI
          processes your request and relevant memo text. Voice conversations
          also send microphone audio to OpenAI, and spoken recaps send text to
          OpenAI to generate speech.
        </p>
        <p>
          Thoughtjar counts AI requests per account to enforce a daily limit.
          Your browser stores your preferred speaking voice. You can change it
          in Settings and manage microphone access in your browser.
        </p>
      </section>
      <section className="panel detail-section">
        <h2>Thoughtjar Plus</h2>
        <p>
          We count monthly transcription time and Pip questions by account.
          Apple handles subscription payments. To verify access, we share an
          app-specific account token with Apple and store it with your
          transaction identifier, purchase environment, dates and subscription
          status until account deletion. Deleting Thoughtjar data does not
          cancel Apple billing. Manage or cancel your subscription in Settings
          under your Apple Account → Subscriptions.
        </p>
        <h2>Sharing and deletion</h2>
        <p>
          On iPhone, open Account and choose Delete Account. Confirm with your
          password to permanently remove your account, memos, drafts, stories
          and shared links. Stored media is queued for deletion. Thoughtjar also
          removes this account’s recordings on that iPhone, including unsynced
          audio. Copies on other devices and exported files may remain. If the
          connection drops, the app can check for confirmation when reopened.
          For 90 days we keep a one-way digest of your account ID and a random
          request ID for this check.
        </p>
        <p>
          Anyone with a memo’s share link can read its title, summary,
          transcript, and featured quote. The original audio stays in your
          account. You can revoke the link from the memo. Thoughtjar screens
          public text for abuse. When you report a memo, Harakumo emails support
          the public link, case number and reason. We keep the report with the
          memo until deletion. Support email may remain after deletion.
        </p>
        <p>
          If you email a memo, Harakumo delivers the message to the address you
          enter. You can delete a memo from your library. Deleting a memo or
          revoking a link still leaves recipients with any copies they already
          saved.
        </p>
      </section>
    </main>
  );
}
