import { extraAi } from "../../lib/extra-ai";
import type { ReactNode } from "react";
import { Logo, LookToggle } from "../../ui/components";
import { Icon, type IconName } from "../../ui/icons";
import { FirstStepsList } from "../../ui/FirstSteps";
import { PickerShortcut } from "../../ui/PickerShortcut";
import { platform } from "../../lib/platform";
import { REDDIT_START_MESSAGE } from "../../lib/reddit-import";
import { TryIt } from "./TryIt";
import { MacKeys } from "./MacKeys";

/** Firefox on a Mac misses the picker shortcut in text boxes where no script of ours listens. */
const macFirefox = import.meta.env.FIREFOX && /Mac/.test(navigator.platform);

/** First-run page: what the extension does, with one real keep and one real send to try on the page. */
export function App() {
  const library = browser.runtime.getURL("/library.html");
  const options = browser.runtime.getURL("/options.html");
  return (
    <div className="welcome">
      <header className="top">
        <Logo />
        <span className="spacer" />
        <LookToggle />
      </header>

      <section className="hero">
        <div className="hero-copy">
          <p className="gk-eyebrow">Your personal reaction library</p>
          <h1>Go keep something.</h1>
          <p className="sub">
            Hover any picture or GIF on Reddit and press Keep. Then, in any reply box, press <PickerShortcut />, type what it
            says or what you're answering, and press <kbd className="gk-kbd">↵</kbd>. It lands in the reply.
          </p>
          <div className="cta">
            <a className="gk-btn primary big" href="https://www.reddit.com/r/reactiongifs/" target="_blank" rel="noreferrer">
              Go to r/reactiongifs <Icon name="external" />
            </a>
          </div>
        </div>
        <TryIt />
      </section>

      {macFirefox && <MacKeys />}

      <BringIn library={library} />

      <FirstStepsList />

      <section className="extras">
        <h2>Optional extras</h2>
        <div className="extra-grid">
          <Extra icon="sparkle" title="AI that gets the joke" href={`${options}#connect-ai`}>
            Names the meme, reads its text and tags when to post it, with your own key for Claude, Gemini or any OpenAI-compatible service
            {extraAi() ? `, or with ${extraAi()!.name}, which passes what it reads through ${extraAi()!.leavesTo}.` : "."}
          </Extra>
          <Extra icon="cloud" title="Sync" href={`${options}#sync`}>
            The same library on every device you use, through storage of your own. Encrypted before it leaves.
          </Extra>
          <Extra icon="keyboard" title="Make the shortcut yours" href={`${options}#picker`}>
            Rebind the picker to whatever your fingers already know.
          </Extra>
        </div>
        <p className="privacy gk-muted">
          Nothing leaves this device until you turn on something that needs to send it, and then it goes only where you point it.
        </p>
      </section>
    </div>
  );
}

/** Already have a pile: Reddit saved posts and a folder, both brought in by the library's import. */
function BringIn({ library }: { library: string }) {
  const importing = `${library}#import`;
  // Reddit is asked who is signed in only when the person asks for the import, never on opening this page.
  const startReddit = () => {
    void platform()
      .messages.send({ type: REDDIT_START_MESSAGE })
      .finally(() => location.assign(importing));
  };
  return (
    <section className="bring-in" aria-labelledby="bring-in-title">
      <h2 id="bring-in-title">Already have a pile? Bring it in.</h2>
      <div className="bring-grid">
        <div className="bring-card">
          <b>Your Reddit saved posts</b>
          <span className="gk-muted">With their titles, so you can find them by what the post said. Uses your Reddit sign-in here.</span>
          <div className="bring-actions">
            <button type="button" className="gk-btn" onClick={startReddit}>
              Bring them in
            </button>
          </div>
        </div>
        <div className="bring-card">
          <b>A folder on this computer</b>
          <span className="gk-muted">Pictures, GIFs, videos and zips. Folder names become tags; copies are kept once.</span>
          <div className="bring-actions">
            <a className="gk-btn" href={importing}>
              <Icon name="folder" /> Bring it in
            </a>
          </div>
        </div>
      </div>
      <p className="gk-muted bring-back">
        Had GonnaKeepThis before? <a href={importing}>Bring your library back from its folder</a>: pick the folder with library.json in it, and
        every picture comes back with its tags.
      </p>
    </section>
  );
}

function Extra({ icon, title, href, children }: { icon: IconName; title: string; href: string; children: ReactNode }) {
  return (
    <a className="extra" href={href}>
      <span className="extra-ico">
        <Icon name={icon} />
      </span>
      <b>{title}</b>
      <span className="gk-muted">{children}</span>
    </a>
  );
}
