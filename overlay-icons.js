// Settings and the video overlay use the same artwork and saved order.
(() => {
  const icons = {
    "pip": { label: "Picture-in-picture", paths: '<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="M12.5 12.5h5v4h-5z"/>' },
    "download-x": { label: "X download", paths: '<path d="M4 4h4l12 16h-4L4 4ZM20 4 4 20"/>' },
    "downie": { label: "Downie", paths: '<path d="M12 4v9"/><path d="m8.5 10.5 3.5 3.5 3.5-3.5"/><path d="M5 18h14"/>' },
    "luna": { label: "Summaries", paths: '<path class="luna-sparkle" d="M10 4c1 6 2 7 8 8-6 1-7 2-8 8-1-6-2-7-8-8 6-1 7-2 8-8ZM19 2v6m-3-3h6"/><path class="luna-slash-gap" d="M3 3 21 21"/><path class="luna-slash" d="M3 3 21 21"/>' },
    "reader": { label: "Reader", paths: '<path class="reader-bookmark" d="M7 3h10a2 2 0 0 1 2 2v16l-7-4-7 4V5a2 2 0 0 1 2-2Z"/><path class="reader-slash-gap" d="M3 3 21 21"/><path class="reader-slash" d="M3 3 21 21"/>' },
    "raindrop": { label: "Raindrop", paths: '<path d="M6 19h12a4 4 0 0 0 .7-7.94A7 7 0 0 0 5.2 9.1 5 5 0 0 0 6 19Z"/>' }
  };
  const defaults = Object.keys(icons);
  const order = value => [...new Set([...(Array.isArray(value) ? value : []), ...defaults])]
    .filter(action => typeof action === "string" && Object.hasOwn(icons, action));
  const svg = action => `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[action].paths}</svg>`;
  globalThis.MVSOverlayIcons = { order, svg, label: action => icons[action].label };
})();
