import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const SEMVER_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

function readJson(filePath) {
	return JSON.parse(readFileSync(filePath, "utf8"));
}

function writeJson(filePath, value) {
	writeFileSync(filePath, `${JSON.stringify(value, null, "\t")}\n`, "utf8");
}

function bumpSemver(current, kind) {
	const core = String(current || "").split(/[-+]/)[0];
	const parts = core.split(".").map((n) => Number.parseInt(n, 10));
	if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) {
		throw new Error(`Invalid current semver version: "${current}"`);
	}
	const [major, minor, patch] = parts;
	if (kind === "major") return `${major + 1}.0.0`;
	if (kind === "minor") return `${major}.${minor + 1}.0`;
	if (kind === "patch") return `${major}.${minor}.${patch + 1}`;
	throw new Error(`Unsupported version bump kind: "${kind}"`);
}

function resolveTargetVersion(args, pkg) {
	const explicitArg = args.find((arg) => !arg.startsWith("-"));
	if (explicitArg) {
		if (explicitArg === "major" || explicitArg === "minor" || explicitArg === "patch") {
			const next = bumpSemver(pkg.version, explicitArg);
			pkg.version = next;
			writeJson("package.json", pkg);
			return next;
		}
		if (!SEMVER_RE.test(explicitArg)) {
			throw new Error(`Version must match semver (e.g. 1.0.0), got: "${explicitArg}"`);
		}
		pkg.version = explicitArg;
		writeJson("package.json", pkg);
		return explicitArg;
	}

	const fromEnvOrPkg = process.env.npm_package_version || pkg.version;
	if (!SEMVER_RE.test(String(fromEnvOrPkg || ""))) {
		throw new Error(`Could not determine valid semver target version: "${fromEnvOrPkg}"`);
	}
	return fromEnvOrPkg;
}

function isInsideGitWorkTree() {
	try {
		const out = execFileSync("git", ["rev-parse", "--is-inside-work-tree"], {
			stdio: ["ignore", "pipe", "ignore"],
			encoding: "utf8",
		});
		return out.trim() === "true";
	} catch {
		return false;
	}
}

const args = process.argv.slice(2);
const shouldGitAdd = args.includes("--git-add");

const pkg = readJson("package.json");
const targetVersion = resolveTargetVersion(args, pkg);

const manifest = readJson("manifest.json");
const { minAppVersion } = manifest;
if (!minAppVersion) {
	throw new Error("manifest.json is missing required 'minAppVersion'");
}
manifest.version = targetVersion;
writeJson("manifest.json", manifest);

const versions = existsSync("versions.json") ? readJson("versions.json") : {};
versions[targetVersion] = minAppVersion;
writeJson("versions.json", versions);

if (shouldGitAdd && isInsideGitWorkTree()) {
	execFileSync("git", ["add", "manifest.json", "versions.json"], {
		stdio: "inherit",
	});
}

console.log(`Updated manifest.json and versions.json to ${targetVersion} (minAppVersion ${minAppVersion})`);
