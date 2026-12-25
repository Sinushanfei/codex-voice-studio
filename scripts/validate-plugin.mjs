import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pluginRoot = resolve(workspaceRoot, "plugins", "codex-voice-studio");
const manifestPath = resolve(pluginRoot, ".codex-plugin", "plugin.json");
const marketplacePath = resolve(workspaceRoot, ".agents", "plugins", "marketplace.json");
const failures = [];

function fail(message) {
  failures.push(message);
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJson(path, label) {
  if (!existsSync(path) || !statSync(path).isFile()) {
    fail(`${label} is missing: ${path}`);
    return null;
  }

  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(`${label} is not valid JSON (${error instanceof Error ? error.message : String(error)})`);
    return null;
  }
}

function requireString(value, label) {
  if (typeof value !== "string" || !value.trim()) {
    fail(`${label} must be a non-empty string`);
    return false;
  }
  return true;
}

function resolveContainedRelativePath(base, value, label) {
  if (!requireString(value, label)) return null;
  if (isAbsolute(value) || !value.startsWith("./") || value.split(/[\\/]/).includes("..")) {
    fail(`${label} must be a ./-prefixed relative path without parent components`);
    return null;
  }

  const target = resolve(base, value);
  const relativePath = relative(base, target);
  if (relativePath === ".." || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) {
    fail(`${label} must stay inside its package root`);
    return null;
  }
  return target;
}

const manifest = readJson(manifestPath, "Codex compatibility manifest");
if (isRecord(manifest)) {
  for (const key of ["name", "version", "description", "author", "skills", "interface"]) {
    if (!(key in manifest)) fail(`manifest is missing required field "${key}"`);
  }

  if (requireString(manifest.name, 'manifest field "name"') && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(manifest.name)) {
    fail('manifest field "name" must use lowercase kebab-case');
  }
  if (requireString(manifest.version, 'manifest field "version"') && !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(manifest.version)) {
    fail('manifest field "version" must be a semantic version');
  }
  requireString(manifest.description, 'manifest field "description"');

  if (!isRecord(manifest.author)) {
    fail('manifest field "author" must be an object');
  } else {
    requireString(manifest.author.name, 'manifest field "author.name"');
    if (manifest.author.url !== undefined) {
      try {
        const authorUrl = new URL(manifest.author.url);
        if (!/^https?:$/.test(authorUrl.protocol)) fail('manifest field "author.url" must use HTTP or HTTPS');
      } catch {
        fail('manifest field "author.url" must be an absolute HTTP or HTTPS URL');
      }
    }
  }

  const skillsRoot = resolveContainedRelativePath(pluginRoot, manifest.skills, 'manifest field "skills"');
  if (skillsRoot) {
    if (!existsSync(skillsRoot) || !statSync(skillsRoot).isDirectory()) {
      fail(`skills directory does not exist: ${manifest.skills}`);
    } else {
      const skillDirectories = readdirSync(skillsRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);

      if (skillDirectories.length === 0) fail("skills directory does not contain any skill subdirectories");

      for (const skillDirectory of skillDirectories) {
        const skillPath = resolve(skillsRoot, skillDirectory, "SKILL.md");
        if (!existsSync(skillPath) || !statSync(skillPath).isFile()) {
          fail(`skill "${skillDirectory}" is missing SKILL.md`);
          continue;
        }

        const skillText = readFileSync(skillPath, "utf8");
        const frontmatter = skillText.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
        if (!frontmatter) {
          fail(`skill "${skillDirectory}" is missing YAML frontmatter`);
          continue;
        }
        for (const key of ["name", "description"]) {
          const pattern = new RegExp(`^${key}:\\s*\\S`, "m");
          if (!pattern.test(frontmatter[1])) fail(`skill "${skillDirectory}" frontmatter needs a non-empty ${key}`);
        }
        if (!skillText.slice(frontmatter[0].length).trim()) {
          fail(`skill "${skillDirectory}" needs instructions after its frontmatter`);
        }
      }
    }
  }

  if (!isRecord(manifest.interface)) {
    fail('manifest field "interface" must be an object');
  } else {
    for (const key of ["displayName", "shortDescription", "longDescription", "developerName", "category"]) {
      requireString(manifest.interface[key], `manifest field "interface.${key}"`);
    }
    if (!Array.isArray(manifest.interface.capabilities) || manifest.interface.capabilities.length === 0 || manifest.interface.capabilities.some((item) => typeof item !== "string" || !item.trim())) {
      fail('manifest field "interface.capabilities" must be a non-empty array of strings');
    }
    if (!Array.isArray(manifest.interface.defaultPrompt) || manifest.interface.defaultPrompt.length === 0 || manifest.interface.defaultPrompt.some((item) => typeof item !== "string" || !item.trim())) {
      fail('manifest field "interface.defaultPrompt" must be a non-empty array of strings');
    }
  }
}

const marketplace = readJson(marketplacePath, "repo-local plugin marketplace");
if (isRecord(marketplace)) {
  requireString(marketplace.name, 'marketplace field "name"');
  if (!isRecord(marketplace.interface)) {
    fail('marketplace field "interface" must be an object');
  } else {
    requireString(marketplace.interface.displayName, 'marketplace field "interface.displayName"');
  }

  if (!Array.isArray(marketplace.plugins)) {
    fail('marketplace field "plugins" must be an array');
  } else {
    const entries = marketplace.plugins.filter((entry) => isRecord(entry) && entry.name === manifest?.name);
    if (entries.length !== 1) {
      fail(`marketplace must contain exactly one entry for "${manifest?.name || "the plugin"}"`);
    }

    for (const entry of marketplace.plugins) {
      if (!isRecord(entry)) {
        fail("each marketplace plugin entry must be an object");
        continue;
      }
      requireString(entry.name, 'marketplace plugin field "name"');
      requireString(entry.category, `marketplace plugin "${entry.name || "unknown"}" category`);

      let sourcePath = null;
      if (typeof entry.source === "string") {
        sourcePath = entry.source;
      } else if (isRecord(entry.source)) {
        if (entry.source.source !== "local") fail(`marketplace plugin "${entry.name}" must use a local source`);
        sourcePath = entry.source.path;
      } else {
        fail(`marketplace plugin "${entry.name}" needs a local source path`);
      }

      const target = resolveContainedRelativePath(workspaceRoot, sourcePath, `marketplace plugin "${entry.name}" source.path`);
      if (target && (!existsSync(target) || !statSync(target).isDirectory())) {
        fail(`marketplace plugin "${entry.name}" source.path does not resolve to a directory`);
      }
      if (target && entry.name === manifest?.name && target !== pluginRoot) {
        fail(`marketplace plugin "${entry.name}" source.path does not point to its declared package`);
      }

      if (!isRecord(entry.policy)) {
        fail(`marketplace plugin "${entry.name}" policy must be an object`);
      } else {
        if (!["AVAILABLE", "INSTALLED_BY_DEFAULT", "NOT_AVAILABLE"].includes(entry.policy.installation)) {
          fail(`marketplace plugin "${entry.name}" has an unsupported installation policy`);
        }
        requireString(entry.policy.authentication, `marketplace plugin "${entry.name}" authentication policy`);
      }
    }
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`Plugin validation failed: ${failure}`);
  process.exitCode = 1;
} else {
  console.log("Plugin package static validation passed (Codex manifest, skill frontmatter, and repo marketplace paths/policies).");
}
