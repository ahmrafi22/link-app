"use client";

import { useEffect, useRef, type ReactNode } from "react";

import { Cover } from "./app-ui";
import { HeroPhone } from "./hero-phone";
import { SAVES, type Save } from "./saves";
import { Clouds, Moon, Stars } from "./sky";
import { wantsStillness } from "./use-steps";

/** A saved picture with a white rim, as they lie on the app's canvas. */
function Print({ save, depth, place }: { save: Save; depth: number; place: string }) {
  return (
    <div className={`drift drift--${place}`} data-depth={depth}>
      <div className="print">
        <Cover save={save} />
        <span>{save.title}</span>
      </div>
    </div>
  );
}

/**
 * The opening picture. Every layer has a depth: how far it trails behind the page
 * on scroll, and leans with the pointer. Far things (the moon) trail the most;
 * things in front of the phone run ahead (negative).
 */
export function HeroScene({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const scene = ref.current;
    if (!scene || wantsStillness()) return;
    const layers = [...scene.querySelectorAll<HTMLElement>("[data-depth]")].map((el) => ({
      el,
      depth: Number(el.dataset.depth),
    }));
    const phone = scene.querySelector<HTMLElement>(".stage__phone");
    const goal = { x: 0, y: 0 };
    const now = { x: 0, y: 0 };
    let raf = 0;

    const draw = () => {
      raf = 0;
      const scrolled = window.scrollY;
      if (scrolled > scene.offsetHeight) return;
      now.x += (goal.x - now.x) * 0.09;
      now.y += (goal.y - now.y) * 0.09;
      for (const { el, depth } of layers) {
        el.style.transform = `translate3d(${(-now.x * depth * 60).toFixed(2)}px, ${(scrolled * depth - now.y * depth * 40).toFixed(2)}px, 0)`;
      }
      if (phone) {
        const level = Math.min(1, scrolled / 520);
        phone.style.setProperty("--turn", (now.x * 5 + level * 11).toFixed(2));
        phone.style.setProperty("--nod", (-now.y * 4 - level * 5).toFixed(2));
      }
      if (Math.abs(goal.x - now.x) + Math.abs(goal.y - now.y) > 0.002) ask();
    };
    const ask = () => {
      raf ||= requestAnimationFrame(draw);
    };
    const onPointer = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      goal.x = (event.clientX / window.innerWidth) * 2 - 1;
      goal.y = (event.clientY / window.innerHeight) * 2 - 1;
      ask();
    };
    ask();
    window.addEventListener("scroll", ask, { passive: true });
    scene.addEventListener("pointermove", onPointer, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", ask);
      scene.removeEventListener("pointermove", onPointer);
    };
  }, []);

  return (
    <header className="hero" ref={ref}>
      <div className="hero__layer" data-depth="0.5">
        <Stars words={[60, 800, 110, 600]} />
      </div>
      <div className="hero__layer hero__moon" data-depth="0.42">
        <Moon id="hero-moon" />
      </div>
      <div className="hero__layer" data-depth="0.3">
        <Clouds bank="far" />
      </div>
      <div className="stage stage--back">
        <Print save={SAVES.coast} depth={0.24} place="a" />
        <Print save={SAVES.camera} depth={0.2} place="b" />
      </div>
      <div className="hero__layer" data-depth="0.16">
        <Clouds bank="mid" />
      </div>
      <div className="stage">
        <div className="stage__phone">
          <HeroPhone />
        </div>
        <Print save={SAVES.type} depth={-0.12} place="c" />
        <Print save={SAVES.lighthouse} depth={-0.07} place="d" />
      </div>
      <div className="hero__layer hero__layer--near">
        <Clouds bank="near" />
      </div>
      <div className="hero__text">{children}</div>
    </header>
  );
}
