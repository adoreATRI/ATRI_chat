import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const changelogPath = resolve(projectRoot, 'CHANGELOG.md');

function git(args) {
  return execFileSync('git', args, { cwd: projectRoot, encoding: 'utf8' }).trim();
}

function latestTagRange() {
  try {
    const tag = git(['describe', '--tags', '--abbrev=0']);
    return `${tag}..HEAD`;
  } catch {
    return 'HEAD';
  }
}

function normalizeSubject(subject) {
  const match = subject.match(/^(\w+)(?:\(([^)]+)\))?!?:\s+(.+)$/);
  if (!match) return { section: 'Changed', text: subject };

  const [, type, scope, message] = match;
  const section = type === 'feat' ? 'Added' : type === 'fix' ? 'Fixed' : 'Changed';
  const prefix = scope ? `${scope}: ` : '';
  return { section, text: `${prefix}${message}` };
}

function groupedCommitBullets() {
  const range = latestTagRange();
  const args = ['log', '--no-merges', '--pretty=%s'];
  if (range !== 'HEAD') args.push(range);
  const subjects = git(args).split('\n').map(line => line.trim()).filter(Boolean);
  const groups = { Added: [], Changed: [], Fixed: [] };
  const seen = new Set();

  for (const subject of subjects) {
    const { section, text } = normalizeSubject(subject);
    const key = `${section}:${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    groups[section].push(`- ${text}`);
  }

  return groups;
}

function renderUnreleased(groups) {
  const sections = ['Added', 'Changed', 'Fixed']
    .map(section => {
      const lines = groups[section];
      return lines.length ? `### ${section}\n\n${lines.join('\n')}` : '';
    })
    .filter(Boolean);

  return sections.length ? sections.join('\n\n') : '### Changed\n\n- No unreleased changes.';
}

const header = `# Changelog

All notable changes to ATRI Chat are documented in this file.

This project follows Conventional Commits. Run \`npm run changelog\` before release commits to refresh the Unreleased section from Git history.

## [Unreleased]

`;

const current = existsSync(changelogPath) ? readFileSync(changelogPath, 'utf8') : '';
const afterUnreleased = current.split(/^## \[Unreleased\]\n/im)[1]?.split(/^## /m).slice(1).join('## ') || '';
const tail = afterUnreleased ? `\n\n## ${afterUnreleased.trim()}\n` : '\n';
writeFileSync(changelogPath, `${header}${renderUnreleased(groupedCommitBullets())}${tail}`);
