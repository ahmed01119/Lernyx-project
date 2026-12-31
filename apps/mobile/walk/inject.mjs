// Puts the walk (page.js) into the pages already copied into a native project, for a test build:
//   node walk/inject.mjs ios/App/App/public
// Those copies are not in git, and `cap sync` replaces them: a build for people never has it.
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const pages = process.argv[2];
const index = join(pages, 'index.html');
const html = readFileSync(index, 'utf8');
const tag = '<script src="/walk.js"></script>';
copyFileSync(join(import.meta.dirname, 'page.js'), join(pages, 'walk.js'));
if (!html.includes(tag)) writeFileSync(index, html.replace('<head>', `<head>${tag}`));
