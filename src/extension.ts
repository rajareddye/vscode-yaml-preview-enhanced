import * as vscode from 'vscode';
import { SECTION, readConfig, toPlantUmlSettings } from './config';
import { EXPORT_CHOICES, runExport } from './exporter';
import { DiagramRunner, YamlPreview, isYamlDocument } from './preview';
import { PlantUmlRunner } from './plantuml-runner';

export { DEFAULTS } from './config';

/**
 * `overrides` exists for tests (a fake PlantUML runner, a short debounce);
 * VS Code calls `activate(context)` only.
 */
export function activate(
  context: vscode.ExtensionContext,
  overrides: { runner?: DiagramRunner; debounceMs?: number } = {},
): YamlPreview {
  const preview = new YamlPreview(
    context,
    overrides.runner ?? new PlantUmlRunner(),
    overrides.debounceMs,
  );

  const register = (name: string, fn: (...args: unknown[]) => unknown) =>
    context.subscriptions.push(
      vscode.commands.registerCommand(
        `${SECTION}.${name}`,
        async (...args: unknown[]) => {
          try {
            return await fn(...args);
          } catch (e) {
            void vscode.window.showErrorMessage(
              `YAML Preview: ${e instanceof Error ? e.message : String(e)}`,
            );
          }
        },
      ),
    );

  register('show', async (arg: unknown) => {
    const doc = vscode.window.activeTextEditor?.document;
    const uri =
      arg instanceof vscode.Uri
        ? arg
        : doc && isYamlDocument(doc)
          ? doc.uri
          : undefined;
    if (!uri) {
      void vscode.window.showWarningMessage(
        'YAML Preview: open a YAML file first.',
      );
      return;
    }
    await preview.show(uri);
  });

  register('toggleView', async () => {
    if (!preview.isOpen) {
      void vscode.window.showInformationMessage(
        'YAML Preview: open a preview first.',
      );
      return;
    }
    await preview.toggleView();
  });

  register('refresh', () => preview.refresh());

  register('export', async () => {
    const pick = await vscode.window.showQuickPick(
      EXPORT_CHOICES.map((c) => ({
        label: c.label,
        description: c.description,
        exportKind: c.kind,
      })),
      { placeHolder: 'Export this YAML file as…' },
    );
    if (pick) {
      await runExport(context, preview, pick.exportKind);
    }
  });

  register('testPlantUml', async () => {
    const cfg = readConfig();
    const settings = toPlantUmlSettings(cfg);
    const probe = await preview.runner.probe(settings);
    if (!probe.ok) {
      const open = 'Open Settings';
      const c = await vscode.window.showErrorMessage(
        `PlantUML is not set up: ${probe.message}`,
        open,
      );
      if (c === open) {
        await vscode.commands.executeCommand(
          'workbench.action.openSettings',
          `${SECTION}.plantuml`,
        );
      }
      return;
    }
    const r = await preview.runner.render(
      '@startuml\nAlice -> Bob: test\n@enduml',
      settings,
    );
    if (r.data && !r.warning) {
      void vscode.window.showInformationMessage(
        `PlantUML works: ${probe.message}. ${cfg.plantumlFormat.toUpperCase()} output, jar ${cfg.plantumlJarPath}, security profile ${cfg.plantumlSecurityProfile}.`,
      );
    } else {
      void vscode.window.showErrorMessage(
        `PlantUML started but could not draw a diagram: ${r.error ?? r.warning ?? 'unknown error'}`,
      );
    }
  });

  context.subscriptions.push(preview);
  return preview;
}

export function deactivate(): void {
  /* subscriptions dispose everything, including running PlantUML processes */
}
