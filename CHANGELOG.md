# Change Log

All notable changes are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [0.2.0]

A smaller extension built around reading YAML as a document.

### Added

- **Document view** (the default): titles become headings, metadata collapses,
  text renders as Markdown, and every other value is a labelled line.
- **Inline PlantUML** drawn locally with `plantuml.jar`, as SVG or PNG
  (`plantumlFormat`). Diagrams can be written as `@startuml` blocks, as
  ` ```plantuml ` fences, or as the value of a `plantuml` key. Copy the source
  or save the diagram from the preview.
- **Images**: SVG and PNG files next to the YAML, `data:` URIs, inline `<svg>`
  markup, and Markdown image syntax. Remote images are opt-in
  (`allowRemoteImages`).
- **Tree view**: every key and value, with line numbers, types, comments,
  anchors and aliases, and lists of records as tables.
- Live update as you type, and selection of the source line from the preview.
- Export to a self-contained HTML file, Markdown, or JSON.
- **Test PlantUML Setup** command.

### Removed (compared with the 0.1.0 prototype, which was never released)

- The JSON and Resolved YAML views, themes, outline, context menu and zen mode.
- Multiple previews, previews-only mode, and the custom editor.
- JSON Schema validation and Problems-panel diagnostics.
- PDF, PNG and JPEG page export through Chrome.
- Customisation files (`style.css`, `head.html`, `config.js`, `parser.js`) and the web extension.
