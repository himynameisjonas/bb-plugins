const inlineTime =
  "[data-message-action-metadata] > .contents:not([data-bb-plugin]) > time[datetime][title]";
const menuTime = "[data-message-metadata] > time[datetime][title]";
const timestamps = `${inlineTime}, ${menuTime}`;

const clock = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const menuClock = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
  hourCycle: "h23",
});
const hoverClock = new Intl.DateTimeFormat(undefined, {
  dateStyle: "full",
  timeStyle: "long",
  hourCycle: "h23",
});

interface ClockEdit {
  node: Text;
  originalText: string;
  originalTitle: string;
  formattedText: string;
  formattedTitle: string;
}

export function mountMessageClock({ signal }: { signal: AbortSignal }) {
  const edits = new Map<HTMLTimeElement, ClockEdit>();

  function restore(time: HTMLTimeElement) {
    const edit = edits.get(time);
    if (!edit) return;
    if (edit.node.data === edit.formattedText) {
      edit.node.data = edit.originalText;
    }
    if (time.title === edit.formattedTitle) time.title = edit.originalTitle;
    edits.delete(time);
  }

  function update(time: Element | null) {
    if (!(time instanceof HTMLTimeElement)) return;
    const node = time.firstChild;
    const date = new Date(time.dateTime);
    if (
      !time.isConnected ||
      !time.matches(timestamps) ||
      !(node instanceof Text) ||
      node !== time.lastChild ||
      !Number.isFinite(date.getTime())
    ) {
      restore(time);
      return;
    }

    const previous = edits.get(time);
    const formattedText = (time.matches(menuTime) ? menuClock : clock).format(date);
    const formattedTitle = hoverClock.format(date);
    edits.set(time, {
      node,
      originalText:
        previous?.node === node && previous.formattedText === node.data
          ? previous.originalText
          : node.data,
      originalTitle: previous?.formattedTitle === time.title ? previous.originalTitle : time.title,
      formattedText,
      formattedTitle,
    });
    if (node.data !== formattedText) node.data = formattedText;
    if (time.title !== formattedTitle) time.title = formattedTitle;
  }

  function visitAdded(node: Node) {
    if (!(node instanceof Element)) return;
    update(node);
    for (const time of node.querySelectorAll(timestamps)) update(time);
  }

  function visitRemoved(node: Node) {
    if (!(node instanceof Element) || node.isConnected) return;
    if (node instanceof HTMLTimeElement) restore(node);
    for (const time of node.querySelectorAll("time")) restore(time);
  }

  const observer = new MutationObserver((records) => {
    for (const record of records) {
      update(record.target instanceof Element ? record.target : record.target.parentElement);
      for (const node of record.removedNodes) visitRemoved(node);
      for (const node of record.addedNodes) visitAdded(node);
    }
  });

  function dispose() {
    observer.disconnect();
    signal.removeEventListener("abort", dispose);
    for (const time of edits.keys()) restore(time);
  }

  if (!signal.aborted) {
    visitAdded(document.documentElement);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["datetime", "title"],
    });
    signal.addEventListener("abort", dispose, { once: true });
  }
  return dispose;
}
