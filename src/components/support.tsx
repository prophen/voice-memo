import { Link } from "./navigation";

export function Support() {
  return (
    <main id="main" className="wrap page">
      <Link href="/">← Back to Thoughtjar</Link>
      <h1>Thoughtjar support</h1>
      <section className="panel detail-section">
        <h2>Contact support</h2>
        <p>
          Email{" "}
          <a href="mailto:nikema@mail.grokbot.com">nikema@mail.grokbot.com</a>{" "}
          with what you tried, what happened and which device you used. If you
          saw an error, include its wording. Leave out passwords, verification
          codes and private recordings.
        </p>
      </section>
      <section className="panel detail-section">
        <h2>Report a public memo</h2>
        <p>
          Open the public link, choose <strong>Report this memo</strong>, select
          a reason and tap <strong>Send report</strong>. You can also email
          support with the link to report abuse or appeal a decision. Threats,
          harassment, hate, sexually explicit posts, graphic violence, spam and
          sharing private information without permission are prohibited. We can
          remove links and block publishers.
        </p>
      </section>
      <section className="panel detail-section">
        <h2>Reset your password</h2>
        <p>
          On the iPhone sign-in screen, tap <strong>Reset your password</strong>
          . Enter your account email and use the code in your inbox to choose a
          new password. If the email is missing, check your spam folder.
        </p>
      </section>
      <section className="panel detail-section">
        <h2>Record offline on iPhone</h2>
        <p>
          Sign in before going offline. Choose{" "}
          <strong>Keep recordings on this iPhone</strong> when prompted. After
          you stop recording, open <strong>On this iPhone</strong> to play or
          export your audio.
        </p>
        <p>
          For a transcript, connect to the internet and choose{" "}
          <strong>Account → Allow OpenAI processing and sync</strong>. This
          starts uploading pending recordings and imports as well as new ones.
        </p>
        <p>
          To pause future uploads and AI requests for this account on this
          iPhone, choose <strong>Account → Stop sharing with OpenAI</strong>.
          Requests already sent may finish.{" "}
          <Link href="/privacy">Privacy policy</Link>
        </p>
      </section>
      <section className="panel detail-section">
        <h2>Age access and private recordings</h2>
        <p>
          If the age check is unavailable or online features are limited, you
          can use private recordings on this iPhone where eligible. Existing
          accounts retain sign-out and password-confirmed deletion controls.
          Contact support for an age-access correction or help accessing
          existing data; changing your Apple age information is not required.
        </p>
      </section>
      <section className="panel detail-section">
        <h2>Delete your account</h2>
        <p>
          Export anything you want to keep first. Deletion removes your online
          memos, transcripts, drafts and stories, disables shared links and
          erases this account’s recordings on this iPhone, including unsynced
          audio. Copies saved elsewhere may remain.
        </p>
        <p>
          On iPhone, open <strong>Account → Delete Account</strong>. Check the
          email address, enter your current password and tap{" "}
          <strong>Delete Account</strong>. Choose <strong>Cancel</strong> to go
          back or <strong>Permanently Delete Account</strong> to confirm.
        </p>
      </section>
    </main>
  );
}
