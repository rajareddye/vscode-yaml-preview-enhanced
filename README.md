# YAML Preview

Read YAML as a document. Titles become headings, metadata folds away, prose
renders as Markdown, and PlantUML diagrams and images appear right where they
are written.

![Document view: headings, Markdown text, PNG and SVG images, and an inline PlantUML sequence diagram](docs/images/document-view.png)

## What you get

**Document view (the default).** Titles become headings. A `metadata` block
collapses into a "Requirement metadata"-style disclosure, `text` and
`description` are rendered as Markdown, and every other value is a labelled
line. Lists of records become tables.

**Inline PlantUML, as SVG or PNG.** A diagram can be written three ways:

````yaml
# 1. a @startuml … @enduml block inside a string
sequence: |
  @startuml
  Alice -> Bob: hello
  @enduml

# 2. a ```plantuml fence inside Markdown text
text: |
  Some prose.

  ```plantuml
  Alice -> Bob: hello
  ```

# 3. the value of a key named plantuml, puml or uml
plantuml: |
  Alice -> Bob: hello
````

Diagrams are drawn locally with `java -jar plantuml.jar`. Set `plantumlFormat`
to `svg` (the default, vector) or `png` (bitmap). Hover over a diagram to copy
its source or save it as SVG or PNG.

**Images.** A value can be a path to an SVG or PNG file next to the YAML, a
`data:image/…` URI, inline `<svg>` markup, or a Markdown image
`![alt](images/chart.png)`. Remote `https://` images are off by default; see
`allowRemoteImages`.

**Tree view.** Every key and value, with line numbers, types, comments, and
anchors and aliases you can click to jump to. Switch with the **Tree** tab or
the **Toggle Document / Tree View** command.

![Tree view in dark mode, with line numbers, types and comments](docs/images/tree-view.png)

**Live and linked.** The preview follows the active YAML editor and updates as
you type. Clicking a line number or a problem selects that place in the editor,
and double-clicking a block does the same.

**Export.** HTML (one self-contained file, with the diagrams and images
embedded), Markdown, or JSON with anchors and merge keys resolved.

## Usage

Open a YAML file and press <kbd>Ctrl+K V</kbd> (<kbd>Cmd+K V</kbd> on macOS),
use the preview icon in the editor title bar, or run **YAML Preview: Show YAML
Preview** from the Command Palette.

| Command                      | What it does                                       |
| ---------------------------- | -------------------------------------------------- |
| Show YAML Preview            | Opens the preview beside the editor.               |
| Toggle Document / Tree View  | Switches the view of the open preview.             |
| Refresh Preview and Diagrams | Re-renders everything, including cached diagrams.  |
| Export…                      | HTML, Markdown or JSON.                            |
| Test PlantUML Setup          | Checks Java and the jar, and draws a test diagram. |

## Requirements

- VS Code 1.82 or newer, desktop.
- Java, and `plantuml.jar`. The default location is `/usr/local/bin/plantuml.jar`
  (download it from the [PlantUML releases](https://github.com/plantuml/plantuml/releases)).
  If you keep it elsewhere, set `plantumlJarPath`, then run **Test PlantUML Setup**.

## Local PlantUML rendering setup

On Debian or Ubuntu, install Java 21, Graphviz, the latest PlantUML jar, and a
`plantuml` wrapper with:

```sh
sudo apt update
sudo apt install -y openjdk-21-jre
sudo apt-get install -y graphviz 2>/dev/null || sudo apt-get install -y graphviz

# Download and install plantuml.jar in one step
wget -qO - https://github.com/plantuml/plantuml/releases/latest/download/plantuml.jar \
  | sudo tee /usr/local/bin/plantuml.jar > /dev/null

# Create executable wrapper
echo -e '#!/bin/bash\nexec java -jar /usr/local/bin/plantuml.jar "$@"' \
  | sudo tee /usr/local/bin/plantuml > /dev/null

# Make wrapper script executable
sudo chmod +x /usr/local/bin/plantuml
```

Verify the installation with:

```sh
plantuml -version
```

`tee` reads from standard input and writes to both standard output and the
specified file. The commands redirect its standard output so that only the
installed jar and wrapper files are written to `/usr/local/bin`.

## Settings

| Setting                   | Default                       | What it controls                                                        |
| ------------------------- | ----------------------------- | ----------------------------------------------------------------------- |
| `defaultView`             | `document`                    | View shown when the preview opens: `document` or `tree`.                |
| `plantumlEnabled`         | `true`                        | Draw inline PlantUML diagrams.                                          |
| `plantumlJarPath`         | `/usr/local/bin/plantuml.jar` | Where `plantuml.jar` is.                                                |
| `javaPath`                | `java`                        | The Java program used to run it.                                        |
| `plantumlFormat`          | `svg`                         | Diagram image format: `svg` or `png`.                                   |
| `plantumlSecurityProfile` | `SANDBOX`                     | PlantUML's sandbox: stops diagrams reading local files or the network.  |
| `plantumlKeys`            | `plantuml`, `puml`, `uml`     | Keys whose value is PlantUML source.                                    |
| `documentTitleKeys`       | `id`, `title`, `name`, …      | Keys whose value becomes a block's heading.                             |
| `documentMetadataKeys`    | `metadata`, `meta`, …         | Keys shown as a collapsed metadata section.                             |
| `documentTextKeys`        | `text`, `description`, …      | Keys whose value is Markdown body text.                                 |
| `documentFlattenKeys`     | `content`, `items`, …         | Keys that only contain other blocks; their children are shown directly. |
| `allowRemoteImages`       | `false`                       | Load `https://` images.                                                 |

## Security

A YAML file you open may come from anywhere, so:

- The preview page has a strict Content-Security-Policy and no inline event
  handlers. File content is HTML-escaped. Markdown renders without raw HTML.
- Images only ever reach the page inside `<img>` elements. An SVG loaded as an
  image cannot run scripts or fetch anything, and PlantUML's output is shown the
  same way.
- PlantUML runs without a shell, with a timeout and an output cap. By default
  (`SANDBOX`) a diagram cannot read local files or use the network. The bundled
  standard library (`!include <C4/…>`) still works.
- Previewing a file never makes a network request on its own. Remote images are
  opt-in.
- In an untrusted workspace, the settings that choose the program that runs
  (`javaPath`, `plantumlJarPath`) and the sandbox level are ignored.

## Limitations

- Desktop only. The web version of VS Code can't run Java, so it can't draw
  PlantUML diagrams.
- Diagrams are pictures: their text can't be selected, and links inside them
  don't work.
- There is one preview panel, and it isn't restored when the window reloads.
- English only.

## Development

```sh
pnpm install
pnpm test          # builds, then runs the whole suite
pnpm check:all     # eslint, prettier and tsc
pnpm package       # builds a .vsix
```

Tests that need Java and `plantuml.jar` run only when both are installed; the
others use a fake PlantUML runner and an in-memory stand-in for the `vscode`
API (`test/vscode-stub.js`). Before a release, also try the extension in an
Extension Development Host (press <kbd>F5</kbd>). See [AGENTS.md](AGENTS.md) for
the architecture.

## Credits and licence

This project started from the VS Code extension of Markdown Preview Enhanced by
Yiyi Wang. It is maintained by Copilot and rajareddy and distributed under the
[MIT License](LICENSE.md). YAML is parsed with
[`yaml`](https://github.com/eemeli/yaml) and Markdown is rendered with
[markdown-it](https://github.com/markdown-it/markdown-it).
