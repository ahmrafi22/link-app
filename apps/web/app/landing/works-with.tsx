"use client";

import { useState, type KeyboardEvent } from "react";

import { Cover } from "./app-ui";
import { Icon, type IconName } from "./icons";
import { SAVES, type Save } from "./saves";

type Source = { id: IconName; name: string; keeps: string[]; example: Save };

/** What the server and the phone read from each place: lib/enrich.ts, lib/transcripts.ts. */
const SOURCES: Source[] = [
  { id: "instagram", name: "Instagram", keeps: ["The caption", "The cover picture", "Words spoken in reels"], example: SAVES.plants },
  { id: "tiktok", name: "TikTok", keeps: ["The caption and creator", "The cover picture", "Words spoken in the video"], example: SAVES.pasta },
  { id: "youtube", name: "YouTube", keeps: ["The video title", "The channel", "The thumbnail"], example: SAVES.ramen },
  { id: "x", name: "X", keeps: ["The post, word for word", "Who wrote it", "Its first photo"], example: SAVES.type },
  { id: "facebook", name: "Facebook", keeps: ["The post title", "The picture", "Words spoken in reels"], example: SAVES.bread },
  { id: "threads", name: "Threads", keeps: ["The post", "Who wrote it", "The picture"], example: SAVES.camera },
  { id: "reddit", name: "Reddit", keeps: ["The title and text", "The community", "The picture"], example: SAVES.coast },
  { id: "pinterest", name: "Pinterest", keeps: ["The pin's title", "Its description", "The picture"], example: SAVES.desk },
  { id: "linkedin", name: "LinkedIn", keeps: ["The post title", "Its description", "The picture"], example: SAVES.watch },
  { id: "github", name: "GitHub", keeps: ["The project and what it's for", "Its main language", "Its stars"], example: SAVES.code },
  { id: "website", name: "Any website", keeps: ["The page title", "Its description", "Its main picture"], example: SAVES.lighthouse },
  { id: "note", name: "Your notes", keeps: ["Anything you type", "Anything you paste", "Text shared from another app"], example: { cover: "", title: "Gift ideas for Mum: the blue teapot, a rosemary plant, that lighthouse book.", from: "note", source: "Note", when: "just now" } },
];

export function WorksWith() {
  const [picked, setPicked] = useState(0);
  const source = SOURCES[picked];

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const move = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!move) return;
    event.preventDefault();
    const next = (picked + move + SOURCES.length) % SOURCES.length;
    setPicked(next);
    event.currentTarget.querySelectorAll("button")[next].focus();
  };

  return (
    <div className="works">
      <div className="works__folder">
        <div className="works__apps" role="tablist" aria-label="Places you can save from" onKeyDown={onKey}>
          {SOURCES.map(({ id, name }, i) => (
            <button
              key={id}
              id={`from-${id}`}
              type="button"
              role="tab"
              aria-selected={i === picked}
              aria-controls="from-details"
              tabIndex={i === picked ? 0 : -1}
              onClick={() => setPicked(i)}
              onPointerEnter={(event) => event.pointerType === "mouse" && setPicked(i)}
            >
              <span>
                <Icon name={id} size={34} />
              </span>
              {name}
            </button>
          ))}
        </div>
      </div>

      <div className="works__save" id="from-details" role="tabpanel" aria-labelledby={`from-${source.id}`}>
        <div className="works__card" key={source.id}>
          {source.example.cover ? (
            <div className="works__picture">
              <Cover save={source.example} />
            </div>
          ) : (
            <p className="works__note">{source.example.title}</p>
          )}
          <h3>
            <Icon name={source.id} size={20} /> {source.id === "note" ? "What a note can be" : `What it keeps from ${source.id === "website" ? "a website" : source.name}`}
          </h3>
          <ul>
            {source.keeps.map((what) => (
              <li key={what}>
                <Icon name="check" size={18} />
                {what}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
