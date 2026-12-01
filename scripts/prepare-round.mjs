#!/usr/bin/env node
// Copies the chosen sites into a fresh round folder, each with its own one-commit git repo.
//
//   node scripts/prepare-round.mjs [--ssg astro,sveltekit | --sites astro/astrowind,astro/astroplate]
//                                  [--sites-repo <path>] [--skills <path>] [--out <path>]
//
// With neither --ssg nor --sites, every SSG in sites.yml with a matching
// migrate-to-cloudcannon/<ssg>/ in the skills is in scope. --sites-repo defaults to this repo,
// and sites come from its HEAD when it has commits, otherwise from the working folders.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const COPY_SKIP = new Set(['.git', 'node_modules', '.DS_Store']);

function fail(message) {
	console.error(`prepare-round: ${message}`);
	process.exit(1);
}

function parseArgs(argv) {
	const opts = {};
	for (let i = 0; i < argv.length; i++) {
		const match = argv[i].match(/^--(ssg|sites|sites-repo|skills|out)(?:=(.*))?$/);
		if (!match) fail(`unknown argument ${argv[i]}`);
		const value = match[2] ?? argv[++i];
		if (!value) fail(`--${match[1]} needs a value`);
		opts[match[1]] = value;
	}
	if (opts.ssg && opts.sites) fail('use --ssg or --sites, not both');
	return opts;
}

function list(value) {
	return value.split(',').map((s) => s.trim()).filter(Boolean);
}

function today() {
	const d = new Date();
	const pad = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Handles the subset sites.yml uses: nested maps, scalars and flow lists.
function parseYaml(text) {
	const root = {};
	const stack = [{ indent: -1, obj: root }];
	text.split('\n').forEach((raw, i) => {
		if (!raw.trim() || raw.trim().startsWith('#')) return;
		const indent = raw.length - raw.trimStart().length;
		const match = raw.trim().match(/^([^:\s][^:]*):(?:\s+(.*))?$/);
		if (!match) fail(`sites.yml line ${i + 1} is outside the supported YAML subset: ${raw.trim()}`);
		while (indent <= stack.at(-1).indent) stack.pop();
		const parent = stack.at(-1).obj;
		const [, key, value] = match;
		if (value === undefined || value === '') {
			parent[key] = {};
			stack.push({ indent, obj: parent[key] });
		} else {
			parent[key] = scalar(value, i + 1);
		}
	});
	return root;
}

function scalar(value, line) {
	if (/^[|>&*!-]/.test(value)) fail(`sites.yml line ${line} is outside the supported YAML subset`);
	if (value.startsWith('[')) {
		if (!value.endsWith(']')) fail(`sites.yml line ${line} has an unclosed list`);
		return list(value.slice(1, -1)).map((v) => scalar(v, line));
	}
	if (value === 'null' || value === '~') return null;
	if (value === 'true') return true;
	if (value === 'false') return false;
	const quoted = value.match(/^(['"])(.*)\1$/);
	return quoted ? quoted[2] : value;
}

function git(cwd, args, options = {}) {
	return spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', ...options });
}

function gitOut(cwd, args) {
	const result = git(cwd, args);
	return result.status === 0 ? result.stdout.trim() : null;
}

// True only when dir is itself the top of a repo with commits, not inside a parent repo.
function hasOwnCommits(dir) {
	const top = gitOut(dir, ['rev-parse', '--show-toplevel']);
	if (!top || fs.realpathSync(top) !== fs.realpathSync(dir)) return false;
	return gitOut(dir, ['rev-parse', '--verify', '-q', 'HEAD']) !== null;
}

function pickSites(registry, opts, skillsDir) {
	if (opts.sites) {
		return list(opts.sites).map((key) => {
			if (!registry[key]) fail(`${key} isn't in sites.yml`);
			return key;
		});
	}

	const allSsgs = [...new Set(Object.values(registry).map((entry) => entry.ssg))];
	let ssgs;
	if (opts.ssg) {
		ssgs = list(opts.ssg);
		for (const ssg of ssgs) if (!allSsgs.includes(ssg)) fail(`no sites for ${ssg} in sites.yml`);
	} else {
		ssgs = allSsgs.filter((ssg) =>
			fs.existsSync(path.join(skillsDir, 'skills', 'migrate-to-cloudcannon', ssg)),
		);
		if (!ssgs.length) fail('no SSG in sites.yml has a matching migrate-to-cloudcannon/<ssg>/ in the skills');
	}

	const random = (keys) => keys[Math.floor(Math.random() * keys.length)];
	return ssgs.flatMap((ssg) => {
		const keys = Object.keys(registry).filter((key) => registry[key].ssg === ssg);
		const plain = keys.filter((key) => !registry[key].bookshop);
		const bookshop = keys.filter((key) => registry[key].bookshop);
		return [plain.length && random(plain), bookshop.length && random(bookshop)].filter(Boolean);
	});
}

function roundFolder(requested) {
	if (requested) {
		const out = path.resolve(requested);
		if (fs.existsSync(out)) fail(`${out} already exists`);
		return out;
	}
	const base = path.join(repoRoot, 'rounds', today());
	let out = base;
	for (let n = 2; fs.existsSync(out); n++) out = `${base}-${n}`;
	return out;
}

function copySite(sitesRepo, key, out, fromHead) {
	const rel = `sites/${key}`;
	if (fromHead) {
		const archive = git(sitesRepo, ['archive', '--format=tar', 'HEAD', '--', rel], {
			encoding: 'buffer',
			maxBuffer: 2 ** 31,
		});
		if (archive.status !== 0 || !archive.stdout.length) fail(`git archive failed for ${rel}; is it committed?`);
		// Drops the leading sites/ so the copy lands at <ssg>/<site>.
		const tar = spawnSync('tar', ['-x', '--strip-components=1', '-C', out], { input: archive.stdout });
		if (tar.status !== 0) fail(`extracting ${rel} failed: ${tar.stderr}`);
	} else {
		fs.cpSync(path.join(sitesRepo, rel), path.join(out, key), {
			recursive: true,
			filter: (src) => !COPY_SKIP.has(path.basename(src)),
		});
	}
}

function baseCommit(dir) {
	// Fixed identity and no signing or global ignores, so the commit holds every copied file.
	const config = ['-c', 'user.name=Migration round', '-c', 'user.email=round@localhost',
		'-c', 'commit.gpgsign=false', '-c', 'core.excludesFile=/dev/null'];
	for (const args of [
		['init', '-q', '-b', 'main'],
		[...config, 'add', '-A', '-f'],
		[...config, 'commit', '-q', '--no-verify', '-m', 'Base'],
	]) {
		const result = git(dir, args);
		if (result.status !== 0) fail(`git ${args.at(-1)} failed in ${dir}: ${result.stderr}`);
	}
}

function skillsInfo(skillsDir) {
	const commit = gitOut(skillsDir, ['rev-parse', 'HEAD']);
	if (!commit) {
		console.warn(`Warning: ${skillsDir} isn't a git repo; round.json records no skills commit.`);
		return { path: skillsDir, commit: null, branch: null, dirty: null };
	}
	return {
		path: skillsDir,
		commit,
		branch: gitOut(skillsDir, ['branch', '--show-current']) || null,
		dirty: gitOut(skillsDir, ['status', '--porcelain']) !== '',
	};
}

const opts = parseArgs(process.argv.slice(2));
const sitesRepo = path.resolve(opts['sites-repo'] ?? repoRoot);
const skillsDir = path.resolve(opts.skills ?? path.join(repoRoot, '..', 'agent-skills'));
const registryPath = path.join(sitesRepo, 'sites.yml');
if (!fs.existsSync(registryPath)) fail(`no sites.yml in ${sitesRepo}`);

const registry = parseYaml(fs.readFileSync(registryPath, 'utf8'));
const chosen = pickSites(registry, opts, skillsDir);
if (!chosen.length) fail('no sites chosen');

const fromHead = hasOwnCommits(sitesRepo);
const sitesCommit = fromHead ? gitOut(sitesRepo, ['rev-parse', 'HEAD']) : null;
if (!fromHead) {
	console.warn(`Warning: ${sitesRepo} has no commits; copying working folders and recording sitesCommit: null.`);
}

const out = roundFolder(opts.out);
fs.mkdirSync(out, { recursive: true });

for (const key of chosen) {
	if (fromHead && gitOut(sitesRepo, ['status', '--porcelain', '--', `sites/${key}`])) {
		console.warn(`Warning: ${key} has uncommitted changes in the sites repo; the round uses HEAD.`);
	}
	copySite(sitesRepo, key, out, fromHead);
	baseCommit(path.join(out, key));
}

const round = {
	date: today(),
	sitesCommit,
	sitesRepo,
	skills: skillsInfo(skillsDir),
	sites: chosen.map((key) => ({ key, ...registry[key] })),
};
fs.writeFileSync(path.join(out, 'round.json'), `${JSON.stringify(round, null, 2)}\n`);

console.log(`\nRound folder: ${out}\n`);
for (const key of chosen) console.log(`  ${key}${registry[key].bookshop ? ' (Bookshop)' : ''}`);
console.log(`
Next:
  1. Start the orchestrator in ${repoRoot}.
  2. Point it at ${skillsDir} and this round folder; migration agents work in ${out}/<ssg>/<site>/.
  3. Delete the round folder once results are graded or captured.`);
