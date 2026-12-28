"use client";

import { useRef } from "react";

import { Cover, Pocket, SearchField, SourceLine } from "./app-ui";
import { Icon } from "./icons";
import { CATEGORIES, SAVES } from "./saves";
import { useSteps } from "./use-steps";

/** The library, a post, the share sheet, "Saved", the library with one save more. */
const TIMES = [3200, 1900, 2000, 1700, 5200] as const;

const { ramen, plants, coast, pasta } = SAVES;
const [cooking, design, ...others] = CATEGORIES;

/** One save, from someone else's app to its folder, over and over. */
export function HeroPhone() {
  const ref = useRef<HTMLDivElement>(null);
  const step = useSteps(ref, TIMES);
  const saved = step === 4;
  const shelf = saved ? [pasta, ramen, plants, coast] : [ramen, plants, coast];

  return (
    <div className="phone" data-step={step} ref={ref} aria-hidden="true">
      <div className="phone__glass">
        <div className="phone__screen">
          <span className="phone__camera" />
          <div className="library">
            <div className="phone__status">
              9:41 <i />
            </div>
            <div className="library__head">
              <img src="/icon.svg" alt="" />
              Library
              <Icon name="settings" size={22} />
            </div>
            <SearchField>{`Search ${saved ? 126 : 125} saves`}</SearchField>
            <div className="library__title">
              Just saved
              <small>
                See all <Icon name="forward" size={14} />
              </small>
            </div>
            <div className="shelf">
              {shelf.map((save) => (
                <div key={save.cover} className={`shelf__item${save === pasta ? " shelf__item--new" : ""}`}>
                  <Cover save={save} />
                  <b>{save.title}</b>
                  <SourceLine save={save} />
                </div>
              ))}
            </div>
            <div className="modes">
              <span className="on">
                <Icon name="albums" size={16} /> Categories
              </span>
              <span>
                <Icon name="website" size={16} /> Platforms
              </span>
            </div>
            <div className="pockets">
              <Pocket
                key={saved ? "after" : "before"}
                fresh={saved}
                folder={saved ? { ...cooking, count: cooking.count + 1, saves: [pasta, ...cooking.saves] } : cooking}
              />
              {[design, ...others.slice(0, 2)].map((folder) => (
                <Pocket key={folder.name} folder={folder} />
              ))}
            </div>
            <span className="library__add">
              <Icon name="add" size={30} />
            </span>
          </div>

          <div className="post">
            <div className="post__picture">
              <Cover save={pasta} />
            </div>
            <div className="post__text">
              <b>{pasta.title}</b>
              Save a cup of the pasta water before you drain it.
            </div>
            <span className="post__share">
              <Icon name="share" size={28} />
            </span>
            <div className="sheet">
              <b>Share</b>
              <div className="sheet__apps">
                <span className="sheet__us">
                  <img src="/icon.svg" alt="" />
                  Moonstash
                </span>
                <span>
                  <i>
                    <Icon name="chat" size={28} />
                  </i>
                  Messages
                </span>
                <span>
                  <i>
                    <Icon name="mail" size={28} />
                  </i>
                  Mail
                </span>
                <span>
                  <i>
                    <Icon name="note" size={26} />
                  </i>
                  Notes
                </span>
              </div>
              <div className="sheet__more">
                <span>
                  <Icon name="copy" size={22} /> Copy link
                </span>
                <span>
                  <Icon name="download" size={22} /> Save video
                </span>
              </div>
            </div>
            <span className="toast">
              <img src="/icon.svg" alt="" />
              Saved to Moonstash
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
