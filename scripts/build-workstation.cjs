const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const HTML = 'streamlined-hf-model-search.html';
const MODULES = ['src/intelligence.js', 'src/deployment.js', 'src/acquisition.js', 'src/research-workspace.js', 'src/workstation-bridge.js'];
const INPUTS = [...MODULES, 'src/queued-transport.js', 'src/research-workspace.css', 'fixtures/metadata/index.json'];
const BLOCKS = {
  modules: ['// BEGIN GENERATED WORKSTATION MODULES', '// END GENERATED WORKSTATION MODULES'],
  styles: ['/* BEGIN GENERATED WORKSTATION STYLE */', '/* END GENERATED WORKSTATION STYLE */'],
  queue: ['// BEGIN GENERATED QUEUED TRANSPORT', '// END GENERATED QUEUED TRANSPORT']
};

function replaceBlock(source, markers, content) {
  const [begin, end] = markers;
  if (source.split(begin).length !== 2 || source.split(end).length !== 2) throw new Error('Missing or duplicate generated marker: ' + begin);
  const from = source.indexOf(begin), to = source.indexOf(end, from);
  if (to < from) throw new Error('Generated markers are out of order.');
  return source.slice(0, from) + begin + '\n' + content.trimEnd() + '\n' + end + source.slice(to + end.length);
}

function normalizeTemplate(html) {
  for (const markers of Object.values(BLOCKS)) html = replaceBlock(html, markers, '');
  return html;
}

function inlineJSON(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

function build({ check = false, root = ROOT } = {}) {
  const read = filename => fs.readFileSync(path.join(root, filename), 'utf8');
  const original = read(HTML), template = normalizeTemplate(original);
  const inputs = Object.fromEntries(INPUTS.map(filename => [filename, read(filename)]));
  const sourceDigest = crypto.createHash('sha256').update(JSON.stringify({ template, inputs })).digest('hex');
  const version = original.match(/const APP_VERSION = '([^']+)'/)[1];
  const info = { version, sourceCommit: null, sourceDigest, baseCommit: 'c14a90d7c53b70350a89550de4583bd4093ae820', buildKind: 'standalone-source' };
  const fixtures = JSON.parse(inputs['fixtures/metadata/index.json']);
  if (!Array.isArray(fixtures.fixtures) || fixtures.fixtures.length > 128) throw new Error('Invalid bundled research fixtures.');
  const modules = 'const WORKSTATION_BUILD = ' + inlineJSON(info) + ';\n' +
    'const DEEPLINED_FIXTURES = ' + inlineJSON(fixtures) + ';\n' +
    MODULES.map(filename => '\n/* Source: ' + filename + ' */\n' + inputs[filename].trimEnd().replace(/<\/script/gi, '<\\/script')).join('\n');
  let output = replaceBlock(template, BLOCKS.modules, modules);
  output = replaceBlock(output, BLOCKS.styles, inputs['src/research-workspace.css']);
  output = replaceBlock(output, BLOCKS.queue, inputs['src/queued-transport.js']);
  if (check && output !== original) throw new Error('Standalone HTML is stale. Run node scripts/build-workstation.cjs and commit the generated file.');
  if (!check) fs.writeFileSync(path.join(root, HTML), output);
  return { sourceDigest, version, htmlBytes: Buffer.byteLength(output), inputs: INPUTS.slice() };
}

if (require.main === module) console.log(JSON.stringify(build({ check: process.argv.includes('--check') }), null, 2));
module.exports = { build, INPUTS, normalizeTemplate, inlineJSON };
