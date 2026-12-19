import { type CSSProperties, type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import type { SaveResponse } from "../../lib/messages";
import { platform } from "../../lib/platform";
import type { Facts } from "../../lib/seen/look-elsewhere";
import { fitLine, fits, parsePool, ranked, reasonWords, type SeenItem, type SeenPool } from "../../lib/seen/pool";
import { parseSeen, SEEN_KEY, SEEN_MESSAGE, SEEN_POOL_KEY } from "../../lib/seen/store";
import { placeLabel, threadWord } from "../../lib/site-labels";
import { Kbd, type PushToast } from "../../ui/components";
import { Icon } from "../../ui/icons";
import { watchLeave } from "../../ui/hover";

/** A first screenful; the rest comes as the page is scrolled. */
const PAGE = 24;
/** Shown this long without a keep counts as passed over, once per visit. */
const PASS_AFTER_MS = 2000;

/** What the site calls the picture says most about it; a post's title is about the post. */
export const seenFacts = (item: SeenItem): Facts => ({
  texts: item.context.mediaText ? [item.context.mediaText, item.context.caption] : [item.context.caption, item.context.parentText, item.context.postTitle, item.context.flair],
  community: item.source.community,
  site: item.source.site,
});

const send = (message: Record<string, unknown>) => platform().messages.send({ type: SEEN_MESSAGE, ...message }).catch(() => undefined);

/** The pool, as stored on this device, followed live. Nothing is read while the switch is off. */
function useSeen(): { on: boolean; pool: SeenPool | undefined } {
  const [on, setOn] = useState(false);
  const [pool, setPool] = useState<SeenPool>();
  useEffect(() => {
    const storage = platform().storage;
    const read = () =>
      void storage.get([SEEN_KEY, SEEN_POOL_KEY]).then((got) => {
        const next = parseSeen(got[SEEN_KEY]).on;
        setOn(next);
        setPool(next ? parsePool(got[SEEN_POOL_KEY]) : undefined);
      });
    read();
    return storage.watch([SEEN_KEY, SEEN_POOL_KEY], read);
  }, []);
  return { on, pool };
}

/**
 * Seen lately: reactions scrolled past on pages and not
 * kept, under the person's own pictures and never among them. Drawn only
 * when "Remember what I scroll past" is on. Each one says why it is here;
 * K keeps it, Backspace says "not for me".
 */
export function SeenLately({
  query,
  showNsfw,
  toast,
  onLook,
  onPane,
}: {
  query: string;
  showNsfw: boolean;
  toast: PushToast;
  onLook: (facts: Facts[]) => void;
  /** Its pane is open or not: the page shows one pane at a time. */
  onPane: (open: boolean) => void;
}) {
  const { on, pool } = useSeen();
  const [limit, setLimit] = useState(PAGE);
  const [picked, setPicked] = useState<string>();
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string>();
  const listRef = useRef<HTMLUListElement>(null);
  const sentinel = useRef<HTMLLIElement>(null);

  // The order is taken when the page opens and when the pool gains or loses
  // something, not on every signal: tiles must not move under the pointer.
  const size = pool?.items.length ?? 0;
  const order = useMemo(() => (pool ? ranked(pool, Date.now()) : []), [size, on]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => order.filter((r) => !gone.has(r.item.key) && fits(r.item, query)), [order, gone, query]);
  const page = shown.slice(0, limit);
  const current = picked ? shown.find((r) => r.item.key === picked) : undefined;

  useEffect(() => setLimit(PAGE), [query]);
  const paneOpen = !!current;
  useEffect(() => {
    onPane(paneOpen);
    return () => onPane(false);
  }, [paneOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  // Back among the person's own pictures: their pane returns.
  useEffect(() => {
    const onFocus = (e: FocusEvent) => {
      if (e.target instanceof Element && e.target.closest(".card") && !listRef.current?.contains(e.target)) setPicked(undefined);
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, []);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setLimit((n) => n + PAGE), { rootMargin: "600px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, [shown.length > limit]); // eslint-disable-line react-hooks/exhaustive-deps

  // Offered and left alone: told to the pool once, as the page is left, so the order does not shift while someone looks.
  const offered = useRef(new Map<string, number>());
  const answered = useRef(new Set<string>());
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const since = new Map<Element, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const key = (e.target as HTMLElement).dataset.key;
          if (!key) continue;
          if (e.isIntersecting) since.set(e.target, performance.now());
          else {
            const from = since.get(e.target);
            since.delete(e.target);
            if (from !== undefined) offered.current.set(key, (offered.current.get(key) ?? 0) + performance.now() - from);
          }
        }
      },
      { threshold: 0.6 },
    );
    for (const el of list.querySelectorAll("li[data-key]")) observer.observe(el);
    return () => {
      const now = performance.now();
      for (const [el, from] of since) {
        const key = (el as HTMLElement).dataset.key;
        if (key) offered.current.set(key, (offered.current.get(key) ?? 0) + now - from);
      }
      observer.disconnect();
    };
  }, [page.length, query]);
  useEffect(() => {
    const report = () => {
      const keys = [...offered.current].filter(([key, ms]) => ms >= PASS_AFTER_MS && !answered.current.has(key)).map(([key]) => key);
      for (const key of keys) answered.current.add(key);
      if (keys.length) void send({ op: "passed", keys });
    };
    const onHide = () => document.visibilityState === "hidden" && report();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", report);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", report);
    };
  }, []);

  if (!on || !pool) return null;
  // Nothing remembered yet: one quiet line, so the switch is seen to be on.
  if (!order.length) {
    return (
      <section className="seen" aria-label="Seen lately" data-testid="seen-lately">
        <header className="seen-head">
          <h2>Seen lately</h2>
          <span className="gk-muted">Nothing yet. Reactions you scroll past on Reddit threads wait here for a second look.</span>
        </header>
      </section>
    );
  }
  if (!shown.length) return null;

  const focusTile = (key: string | undefined) => key && listRef.current?.querySelector<HTMLElement>(`li[data-key="${CSS.escape(key)}"] .card-open`)?.focus();
  const neighbour = (key: string) => {
    const i = shown.findIndex((r) => r.item.key === key);
    return (shown[i + 1] ?? shown[i - 1])?.item.key;
  };
  const leave = (item: SeenItem) => {
    answered.current.add(item.key);
    const next = neighbour(item.key);
    setGone((s) => new Set(s).add(item.key));
    setPicked((p) => (p === item.key ? next : p));
    requestAnimationFrame(() => focusTile(next));
  };
  const back = (item: SeenItem) =>
    setGone((s) => {
      const n = new Set(s);
      n.delete(item.key);
      return n;
    });

  const keep = async (item: SeenItem) => {
    if (busy) return;
    setBusy(item.key);
    try {
      const response = await platform().messages.send<SaveResponse | undefined>({
        type: "gonnakeepthis/save",
        source: item.source,
        context: item.context,
        ...(item.seenUrl ? { seenUrl: item.seenUrl } : {}),
        via: "button",
      });
      if (!response?.ok) return toast(`Could not keep it: ${response?.error ?? "the picture did not come"}. It may be gone from its ${threadWord(item.source)}.`, "error");
      leave(item);
      toast(response.status === "duplicate" ? "You had this one already." : "Kept.", "ok");
    } catch (error) {
      toast(`Could not keep it: ${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      setBusy(undefined);
    }
  };
  const notForMe = (item: SeenItem) => {
    leave(item);
    void send({ op: "dismiss", key: item.key });
    toast("Not for you. It will not come back.", "info", {
      label: "Undo",
      run: () => {
        back(item);
        void send({ op: "restore", item });
      },
    });
  };
  const openThread = (item: SeenItem) => void platform().pages.open(item.source.permalink);

  const onKey = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
    const tile = (e.target as HTMLElement).closest<HTMLElement>("li[data-key]");
    const item = tile && shown.find((r) => r.item.key === tile.dataset.key)?.item;
    if (!tile || !item) return;
    const tiles = [...(listRef.current?.querySelectorAll<HTMLElement>("li[data-key]") ?? [])];
    const at = tiles.indexOf(tile);
    const go = (to: HTMLElement | undefined) => to?.querySelector<HTMLElement>(".card-open")?.focus();
    const row = (dir: 1 | -1) => {
      const box = tile.getBoundingClientRect();
      const mid = box.left + box.width / 2;
      const others = tiles.map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => (dir > 0 ? r.top > box.top + 4 : r.top < box.top - 4));
      if (!others.length) return undefined;
      const edge = dir > 0 ? Math.min(...others.map((o) => o.r.top)) : Math.max(...others.map((o) => o.r.top));
      return others.filter((o) => Math.abs(o.r.top - edge) < 4).sort((a, b) => Math.abs(a.r.left + a.r.width / 2 - mid) - Math.abs(b.r.left + b.r.width / 2 - mid))[0]?.el;
    };
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const run: Record<string, (() => void) | undefined> = {
      ArrowRight: () => go(tiles[at + 1]),
      ArrowLeft: () => go(tiles[at - 1]),
      ArrowDown: () => go(row(1)),
      ArrowUp: () => {
        const up = row(-1);
        // Above the first row are the person's own pictures.
        if (up) go(up);
        else [...document.querySelectorAll<HTMLElement>(".browse > .grid .card-open")].pop()?.focus();
      },
      k: () => void keep(item),
      Backspace: () => notForMe(item),
      Delete: () => notForMe(item),
      e: () => onLook([seenFacts(item)]),
      Enter: () => openThread(item),
    };
    const act = e.shiftKey ? undefined : run[key];
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    act();
  };

  return (
    <section className="seen" aria-label="Seen lately" data-testid="seen-lately">
      <header className="seen-head">
        <h2>Seen lately</h2>
        <span className="gk-muted">
          {query.trim()
            ? `${shown.length.toLocaleString()} you scrolled past ${shown.length === 1 ? "fits" : "fit"} these words. Not yours yet.`
            : `${shown.length.toLocaleString()} you scrolled past and did not keep. Only on this device.`}
        </span>
        <span className="keys gk-muted">
          <Kbd>K</Kbd> keep <Kbd>⌫</Kbd> not for me
        </span>
      </header>
      <div className={current ? "browse with-pane" : "browse"}>
        <ul
          ref={listRef}
          className="grid seen-grid"
          onKeyDown={onKey}
          onFocus={(e) => {
            const key = (e.target as HTMLElement).closest<HTMLElement>("li[data-key]")?.dataset.key;
            if (key) setPicked(key);
          }}
        >
          {page.map(({ item, reason }, i) => (
            <SeenTile
              key={item.key}
              item={item}
              index={i}
              line={fitLine(item, query) ?? reasonWords(reason, item)}
              blur={item.source.nsfw && !showNsfw}
              busy={busy === item.key}
              onPick={() => setPicked(item.key)}
              onKeep={() => void keep(item)}
              onNotForMe={() => notForMe(item)}
              onDead={() => setGone((s) => new Set(s).add(item.key))}
            />
          ))}
          {shown.length > limit && <li ref={sentinel} className="sentinel" aria-hidden="true" />}
        </ul>
        {current && (
          <SeenPane
            item={current.item}
            why={reasonWords(current.reason, current.item)}
            blur={current.item.source.nsfw && !showNsfw}
            busy={busy === current.item.key}
            onKeep={() => void keep(current.item)}
            onNotForMe={() => notForMe(current.item)}
            onLook={() => onLook([seenFacts(current.item)])}
            onFold={() => setPicked(undefined)}
          />
        )}
      </div>
    </section>
  );
}

/** What can be shown of it without having its file: the page's own still, or the small clip its player plays. */
function Preview({ item, live, onRatio, onDead }: { item: SeenItem; live: boolean; onRatio?: (r: number) => void; onDead?: () => void }) {
  const still = item.still ?? (item.kind === "picture" ? (item.seenUrl ?? item.source.originalMediaUrl) : undefined);
  const alt = item.context.mediaText ?? item.context.postTitle ?? "a reaction you scrolled past";
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (live) void v.play().catch(() => undefined);
    else v.pause();
  }, [live]);
  if (item.clip && (live || !still)) {
    return (
      <video
        ref={ref}
        src={item.clip}
        {...(still ? { poster: still } : {})}
        loop
        muted
        playsInline
        preload="metadata"
        aria-label={alt}
        onLoadedMetadata={(e) => e.currentTarget.videoWidth && onRatio?.(e.currentTarget.videoWidth / e.currentTarget.videoHeight)}
        onError={onDead}
      />
    );
  }
  if (still) {
    return (
      <img
        src={still}
        alt={alt}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={(e) => e.currentTarget.naturalWidth && onRatio?.(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
        onError={onDead}
      />
    );
  }
  return <div className="media-placeholder" role="img" aria-label={alt} />;
}

function SeenTile({
  item,
  index,
  line,
  blur,
  busy,
  onPick,
  onKeep,
  onNotForMe,
  onDead,
}: {
  item: SeenItem;
  index: number;
  line: string;
  blur: boolean;
  busy: boolean;
  onPick: () => void;
  onKeep: () => void;
  onNotForMe: () => void;
  onDead: () => void;
}) {
  const [ratio, setRatio] = useState(1);
  const [live, setLive] = useState(false);
  const r = Math.min(2.4, Math.max(0.6, ratio));
  // Stops playing once the pointer has gone, also where no pointerleave comes (re-rendered, scrolled away, window left).
  const leaveWatch = useRef<() => void>(undefined);
  const stopWatch = () => {
    leaveWatch.current?.();
    leaveWatch.current = undefined;
  };
  useEffect(() => stopWatch, []);
  return (
    <li
      data-key={item.key}
      style={{ "--r": r, "--i": index } as CSSProperties}
      onPointerEnter={() => setLive(true)}
      onPointerLeave={() => {
        stopWatch();
        setLive(false);
      }}
      onPointerOver={(e) => {
        if (leaveWatch.current) return;
        leaveWatch.current = watchLeave(e.currentTarget, () => {
          leaveWatch.current = undefined;
          setLive(false);
        });
        setLive(true);
      }}
    >
      <div className={blur ? "card seen-card nsfw" : "card seen-card"} aria-busy={busy}>
        <button type="button" className="card-open" onClick={onPick} onFocus={() => setLive(true)} onBlur={() => setLive(false)}>
          <span className="thumb">
            <Preview item={item} live={live && !blur} onRatio={setRatio} onDead={onDead} />
          </span>
          <span className="caption">
            <span className="where">{placeLabel(item.source)}</span>
            <span className="why">{line}</span>
          </span>
        </button>
        <span className="quick">
          <button type="button" className="quick-btn copy words" disabled={busy} title="Keep it (K)" onClick={onKeep}>
            {busy ? "Keeping…" : "Keep"}
          </button>
          <button type="button" className="quick-btn" aria-label="Not for me" title="Not for me (⌫)" onClick={onNotForMe}>
            <Icon name="close" />
          </button>
        </span>
      </div>
    </li>
  );
}

/** The pane for one of them: what it answered, what was said with it, and why it is here. */
function SeenPane({
  item,
  why,
  blur,
  busy,
  onKeep,
  onNotForMe,
  onLook,
  onFold,
}: {
  item: SeenItem;
  why: string;
  blur: boolean;
  busy: boolean;
  onKeep: () => void;
  onNotForMe: () => void;
  onLook: () => void;
  onFold: () => void;
}) {
  const c = item.context;
  const told = (title: string, text: string | undefined) =>
    text && (
      <section>
        <h3>{title}</h3>
        <p className="said">{text}</p>
      </section>
    );
  return (
    <aside className="inspector seen-pane" aria-label="The picture you scrolled past">
      <header>
        <span className="where">{placeLabel(item.source)}</span>
        <button type="button" className="gk-btn ghost icon" aria-label="Hide this pane" onClick={onFold}>
          <Icon name="close" />
        </button>
      </header>
      <div className={blur ? "view nsfw" : "view"}>
        <Preview item={item} live={!blur} />
      </div>
      <p className="facts">
        {item.kind === "gif" ? "GIF" : item.kind} · not kept · seen {new Date(item.lastAt).toLocaleDateString()}
      </p>
      <ul className="acts">
        <li>
          <button type="button" className="act primary" disabled={busy} onClick={onKeep}>
            <span>{busy ? "Keeping…" : "Keep"}</span>
            <Kbd>K</Kbd>
          </button>
        </li>
        <li>
          <button type="button" className="act" onClick={onNotForMe}>
            <span>Not for me</span>
            <Kbd>⌫</Kbd>
          </button>
        </li>
        <li>
          <button type="button" className="act" onClick={onLook}>
            <span>Look elsewhere</span>
            <Kbd>E</Kbd>
          </button>
        </li>
      </ul>
      {told("In reply to", c.parentText === c.postTitle ? undefined : c.parentText)}
      {told("Said with it", c.caption)}
      {told("Post", c.postTitle)}
      {told("Why it's here", `${why[0]?.toUpperCase() ?? ""}${why.slice(1)}.`)}
      <a className="linkish post" href={item.source.permalink} target="_blank" rel="noreferrer">
        Show it in its {threadWord(item.source)} <Icon name="external" />
      </a>
    </aside>
  );
}
