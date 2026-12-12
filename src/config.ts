import * as vscode from 'vscode';
import { DEFAULT_RENDER_OPTIONS, RenderOptions, ViewName } from './engine';
import type { PlantUmlSettings } from './plantuml-runner';

export const SECTION = 'yaml-preview-enhanced';

export interface Config {
  defaultView: ViewName;
  plantumlEnabled: boolean;
  plantumlJarPath: string;
  javaPath: string;
  plantumlFormat: 'svg' | 'png';
  plantumlSecurityProfile: string;
  plantumlKeys: string[];
  documentTitleKeys: string[];
  documentMetadataKeys: string[];
  documentTextKeys: string[];
  documentFlattenKeys: string[];
  allowRemoteImages: boolean;
}

/**
 * Fallback values. They MUST match the defaults declared in package.json;
 * test/manifest.test.js enforces that.
 */
export const DEFAULTS: Config = {
  defaultView: 'document',
  plantumlEnabled: true,
  plantumlJarPath: '/usr/local/bin/plantuml.jar',
  javaPath: 'java',
  plantumlFormat: 'svg',
  plantumlSecurityProfile: 'SANDBOX',
  plantumlKeys: DEFAULT_RENDER_OPTIONS.plantumlKeys,
  documentTitleKeys: DEFAULT_RENDER_OPTIONS.documentTitleKeys,
  documentMetadataKeys: DEFAULT_RENDER_OPTIONS.documentMetadataKeys,
  documentTextKeys: DEFAULT_RENDER_OPTIONS.documentTextKeys,
  documentFlattenKeys: DEFAULT_RENDER_OPTIONS.documentFlattenKeys,
  allowRemoteImages: false,
};

export function readConfig(): Config {
  const cfg = vscode.workspace.getConfiguration(SECTION);
  const out = {} as Record<string, unknown>;
  for (const key of Object.keys(DEFAULTS) as Array<keyof Config>) {
    out[key] = cfg.get(key, DEFAULTS[key]);
  }
  return out as unknown as Config;
}

export function toRenderOptions(
  c: Config,
  extra: Partial<RenderOptions> = {},
): RenderOptions {
  return {
    expandDepth: DEFAULT_RENDER_OPTIONS.expandDepth,
    plantumlEnabled: c.plantumlEnabled,
    plantumlKeys: c.plantumlKeys,
    documentTitleKeys: c.documentTitleKeys,
    documentMetadataKeys: c.documentMetadataKeys,
    documentTextKeys: c.documentTextKeys,
    documentFlattenKeys: c.documentFlattenKeys,
    allowRemoteImages: c.allowRemoteImages,
    ...extra,
  };
}

export function toPlantUmlSettings(
  c: Config,
  format: 'svg' | 'png' = c.plantumlFormat,
): PlantUmlSettings {
  return {
    jarPath: c.plantumlJarPath,
    javaPath: c.javaPath,
    securityProfile: c.plantumlSecurityProfile,
    timeoutMs: 30000,
    extraArgs: [],
    format,
  };
}
