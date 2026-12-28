import { latestRelease } from "@/lib/release";

import { Bento } from "./landing/bento";
import { Download } from "./landing/download";
import { HeroScene } from "./landing/hero-scene";
import { Icon } from "./landing/icons";
import { Clouds, Moon, Stars } from "./landing/sky";
import { WorksWith } from "./landing/works-with";

import "./landing/site.css";
import "./landing/app-ui.css";
import "./landing/hero.css";
import "./landing/sections.css";
import "./landing/bento.css";

/** The page is prebuilt, and looks for a newer app on GitHub once an hour. */
export const revalidate = 3600;

const STEPS = [
  { phase: 0.22, title: "Share it", text: "Tap Share in any app and pick Moonstash." },
  { phase: 0.55, title: "It gets sorted", text: "It reads the link, sums it up and picks a folder." },
  { phase: 1, title: "Find it again", text: "Search for what you remember, or just wander." },
];

const BEFORE = [
  { title: "Android will ask first", text: "Moonstash isn't on the Play Store yet, so your phone asks you to allow installs from your browser." },
  { title: "You need a Google account", text: "Signing in keeps your library yours, and brings it back on a new phone." },
  { title: "It's an early version", text: "New versions come often. Download the new one and open it to update; your saves stay." },
];

export default async function Home() {
  const release = await latestRelease();

  return (
    <>
      <nav className="nav" aria-label="Main">
        <a className="nav__home" href="#top">
          <picture>
            <source srcSet="/mark.svg" media="(prefers-color-scheme: dark)" />
            <img src="/mark-on-light.svg" alt="" width={30} height={30} />
          </picture>
          Moonstash
        </a>
        <a href="#works-with">Works with</a>
        <a href="#features">Features</a>
        <a href="#how">How it works</a>
        <a className="nav__get" href={release.url}>
          Download
        </a>
      </nav>

      <HeroScene>
        <h1 id="top">Every link you save, sorted for you.</h1>
        <p>
          Share a post, a video or a page from any app. Moonstash reads it, sums it up and files it, so you can find
          it when you need it.
        </p>
        <Download release={release} />
      </HeroScene>

      <main>
        <section className="band" id="works-with">
          <div className="band__head">
            <h2>Works with the apps you already scroll</h2>
            <p>If you can share a link to it, you can save it. Pick a place to see what Moonstash keeps.</p>
          </div>
          <WorksWith />
        </section>

        <section className="band" id="features">
          <div className="band__head">
            <h2>Made for finding things again</h2>
            <p>Saving is the easy part. This is for the day you need it back. The tiles are live, so press and drag.</p>
          </div>
          <Bento />
        </section>

        <section className="how" id="how">
          <Stars />
          <div className="band">
            <div className="band__head">
              <h2>How it works</h2>
            </div>
            <ol>
              {STEPS.map(({ phase, title, text }, i) => (
                <li key={title}>
                  <Moon id={`step-${i}`} phase={phase} />
                  <h3>{title}</h3>
                  <p>{text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>
      </main>

      <footer className="end">
        <div className="end__sky">
          <Stars />
          <Clouds bank="far" />
          <Clouds bank="mid" />
          <Clouds bank="near" />
          <div className="end__get">
            <img src="/mark.svg" alt="" width={116} height={116} />
            <h2>Start your library tonight</h2>
            <Download release={release} />
          </div>
        </div>
        <div className="end__more">
          <ul>
            {BEFORE.map(({ title, text }) => (
              <li key={title}>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ul>
          <div className="end__small">
            <p>
              The saves shown here are made up. App names and logos belong to their owners, who have nothing to do with
              Moonstash.
            </p>
            <a href="https://github.com/ahmrafi22/link-app">
              <Icon name="github" size={18} /> Source on GitHub
            </a>
          </div>
        </div>
      </footer>
    </>
  );
}
