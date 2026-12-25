// style.js: the look of the panel. It uses the page's own colours where they exist.
export const STYLE = `
.mri { position: absolute; inset: 0; display: grid; grid-template-rows: minmax(0, 1fr) auto; background: var(--tray, #142426); color: var(--text, #eef3f1); font: 400 14px/1.4 var(--font, system-ui, sans-serif); }
.mri-panes { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 2px; min-height: 0; background: #000; }
.mri-pane { position: relative; min-width: 0; min-height: 0; margin: 0; background: #000; overflow: hidden; }
.mri-pane canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; touch-action: none; cursor: crosshair; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
.mri-pane input { position: absolute; right: 0; top: 48px; bottom: 50px; width: 22px; height: auto; margin: 0; writing-mode: vertical-lr; direction: rtl; -webkit-appearance: none; appearance: none; background: none; cursor: ns-resize; opacity: .55; }
.mri-pane input:hover, .mri-pane input:focus-visible, .mri-pane:hover input { opacity: 1; }
.mri-pane input::-webkit-slider-runnable-track { width: 2px; background: #8fa39f; border-radius: 1px; }
.mri-pane input::-moz-range-track { width: 2px; background: #8fa39f; border-radius: 1px; }
.mri-pane input::-webkit-slider-thumb { -webkit-appearance: none; width: 14px; height: 8px; margin-left: -6px; background: #eef3f1; border: 0; border-radius: 3px; }
.mri-pane input::-moz-range-thumb { width: 14px; height: 8px; background: #eef3f1; border: 0; border-radius: 3px; }
.mri-pane input:focus-visible { outline: 2px solid #eef3f1; outline-offset: -2px; border-radius: 6px; }
.mri-foot { display: flex; align-items: center; gap: 4px 14px; min-height: 30px; padding: 0 10px 0 16px; font-size: 13px; color: var(--quiet, #a9bab7); }
.mri-foot p { margin: 0; min-width: 0; flex: 1; }
.mri-foot .mri-notes { display: none; }
.mri-foot button, .mri-tabs label { font: inherit; font-weight: 550; color: var(--text, #eef3f1); background: none; border: 0; border-radius: 8px; padding: 4px 8px; min-height: 28px; cursor: pointer; white-space: nowrap; }
.mri-foot button:hover, .mri-tabs label:hover { background: var(--hover, #2b484c); }
.mri-foot button:focus-visible { outline: 2px solid var(--text, #eef3f1); outline-offset: -2px; }
.mri-tabs { display: none; margin: 0; padding: 0; border: 0; min-width: 0; }
.mri-tabs input { position: absolute; opacity: 0; pointer-events: none; }
.mri-tabs span { padding-bottom: 2px; border-bottom: 2px solid transparent; }
.mri-tabs input:checked + span { border-color: currentColor; }
.mri-tabs input:focus-visible + span { outline: 2px solid currentColor; outline-offset: 3px; }
.mri[data-one="on"] .mri-pane:not([data-on]) { display: none; }
.mri[data-one="on"] .mri-tabs { display: flex; }
.mri[data-one="on"] .mri-hint { display: none; }
.mri[data-one="on"] .mri-foot { justify-content: space-between; flex-wrap: wrap; padding: 0 4px; min-height: 44px; }
.mri[data-one="on"] :is(.mri-foot button, .mri-tabs label) { min-height: 44px; min-width: 44px; padding: 11px 9px; }
.mri[data-one="on"] .mri-pane input { width: 44px; opacity: 1; }
.mri[data-one="on"] .mri-pane input::-webkit-slider-thumb { width: 26px; height: 16px; margin-left: -12px; border-radius: 5px; }
.mri[data-one="on"] .mri-pane input::-moz-range-thumb { width: 26px; height: 16px; border-radius: 5px; }
.mri-large { position: fixed !important; inset: 0; z-index: 40; }
.mri-large .mri[data-one="off"] .mri-panes { grid-auto-flow: row; grid-template: minmax(0, 1fr) minmax(0, 1fr) / minmax(0, 2fr) minmax(0, 1fr); }
.mri-large .mri[data-one="off"] .mri-pane[data-on] { grid-area: 1 / 1 / 3 / 2; }
.mri-large .mri-tabs { display: flex; }
.mri-large .mri-foot { flex-wrap: wrap; padding-block: 4px; }
.mri-large .mri-foot .mri-notes:not(:empty) { display: block; order: -1; flex: 1 0 100%; padding: 4px 0 0; color: var(--text, #eef3f1); font-size: 14px; }
.mri-large .mri[data-one="on"] .mri-foot .mri-notes:not(:empty) { padding: 8px 8px 0; }
@media (pointer: coarse) { .mri-pane input { width: 34px; opacity: 1; } }
`;
