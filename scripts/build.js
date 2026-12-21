#!/usr/bin/env node
/**
 * Zero-dependency AutoDirector bundler.
 * Rewrites local ESM imports into a tiny CommonJS-style module registry and
 * hoists SillyTavern host imports to the single dist/index.js entry.
 *
 * Usage: node scripts/build.js
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');
const srcDir = path.join(root, 'src');
const distDir = path.join(root, 'dist');
const entryFile = path.join(srcDir, 'index.js');
const outFile = path.join(distDir, 'index.js');

const IMPORT_RE = /^[ \t]*import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"]\s*;?[ \t]*$/gm;

function toId(absFile) {
    return path.relative(srcDir, absFile).split(path.sep).join('/');
}

function parseClause(clause, spec) {
    const text = clause.trim();
    const result = { namespace: null, named: [], defaultName: null, spec };
    if (text.startsWith('*')) {
        const m = /^\*\s+as\s+([A-Za-z_$][\w$]*)$/.exec(text);
        if (!m) throw new Error(`Unsupported namespace import "${clause}" from ${spec}`);
        result.namespace = m[1];
        return result;
    }
    if (text.startsWith('{')) {
        const inner = text.slice(1, text.lastIndexOf('}'));
        result.named = inner.split(',').map((part) => part.trim()).filter(Boolean).map((part) => {
            const m = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(part);
            if (!m) throw new Error(`Bad named import "${part}" from ${spec}`);
            return { imported: m[1], local: m[2] || m[1] };
        });
        return result;
    }
    // Default import, optionally followed by namespace/named clause.
    const comma = text.indexOf(',');
    if (comma >= 0) {
        const first = text.slice(0, comma).trim();
        const rest = text.slice(comma + 1).trim();
        if (!/^[A-Za-z_$][\w$]*$/.test(first)) throw new Error(`Bad default import "${clause}" from ${spec}`);
        result.defaultName = first;
        const more = parseClause(rest, spec);
        result.namespace = more.namespace;
        result.named = more.named;
        return result;
    }
    if (!/^[A-Za-z_$][\w$]*$/.test(text)) throw new Error(`Unsupported import "${clause}" from ${spec}`);
    result.defaultName = text;
    return result;
}

function isLocalSpecifier(spec) {
    return spec.startsWith('./') || spec.startsWith('../');
}

function namedBindingCode(named) {
    return named.map((n) => (n.imported === n.local ? n.local : `${n.imported}: ${n.local}`)).join(', ');
}

/**
 * @param {string} absFile
 * @param {object} ctx shared build context
 * @returns {string} module id
 */
function collectModule(absFile, ctx) {
    if (ctx.visited.has(absFile)) return toId(absFile);
    ctx.visited.add(absFile);
    const source = fs.readFileSync(absFile, 'utf8');
    const id = toId(absFile);
    const dir = path.dirname(absFile);
    const imports = [];
    let match;
    const re = new RegExp(IMPORT_RE.source, IMPORT_RE.flags);
    while ((match = re.exec(source)) !== null) {
        const clause = parseClause(match[1], match[2]);
        const start = match.index;
        const end = start + match[0].length;
        imports.push({ clause, start, end });
    }

    // Replace imports from the end so earlier offsets stay valid.
    let code = source;
    const header = [];
    for (const imp of imports.sort((a, b) => b.start - a.start)) {
        const { clause } = imp;
        const spec = clause.spec;
        let replacement = '';
        // Relative imports that stay inside src/ are bundled; anything reaching
        // outside src/ (e.g. ../../../../../script.js) is a host external.
        const resolvedTarget = path.resolve(dir, spec);
        const isBundledLocal = isLocalSpecifier(spec) && resolvedTarget.startsWith(srcDir + path.sep);
        if (isBundledLocal) {
            const target = resolvedTarget;
            if (!fs.existsSync(target)) throw new Error(`Unresolved local import "${spec}" in ${id}`);
            // Register dependencies in source order regardless of replacement order.
            collectModule(target, ctx);
            const targetId = toId(target);
            const targetExports = ctx.modules.get(targetId)?.exportNames || [];
            for (const n of clause.named) {
                if (!targetExports.includes(n.imported)) {
                    throw new Error(`Import "${n.imported}" from "${targetId}" (used by ${id}) is not exported`);
                }
            }
            if (clause.namespace) replacement = `const ${clause.namespace} = __require(${JSON.stringify(targetId)});`;
            if (clause.named.length) replacement += `const { ${namedBindingCode(clause.named)} } = __require(${JSON.stringify(targetId)});`;
            if (clause.defaultName) replacement += `const ${clause.defaultName} = __require(${JSON.stringify(targetId)}).default;`;
        } else {
            let extVar = ctx.externals.get(spec);
            if (!extVar) {
                extVar = `__ad_ext_${ctx.externals.size}`;
                ctx.externals.set(spec, extVar);
                ctx.hoisted.push(`import * as ${extVar} from ${JSON.stringify(spec)};`);
            }
            if (clause.namespace) replacement = `const ${clause.namespace} = ${extVar};`;
            if (clause.named.length) replacement += `const { ${namedBindingCode(clause.named)} } = ${extVar};`;
            if (clause.defaultName) replacement += `const ${clause.defaultName} = ${extVar}.default;`;
        }
        code = `${code.slice(0, imp.start)}${replacement}${code.slice(imp.end)}`;
        header.push(replacement);
    }

    const exports = [];
    for (const reExp of [/^export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm, /^export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gm, /^export\s+class\s+([A-Za-z_$][\w$]*)/gm]) {
        let m;
        while ((m = reExp.exec(code)) !== null) exports.push(m[1]);
    }
    if (/^\s*export\s+default\s+/m.test(code) || /^\s*export\s*\{/m.test(code)) {
        throw new Error(`Unsupported export form in ${id}; use exported function/const/class declarations`);
    }
    const exportNames = [...new Set(exports)];
    code = code.replace(/^export\s+/gm, '');
    if (/^\s*import\s+/m.test(code)) throw new Error(`Unprocessed import remains in ${id}`);
    if (/^\s*export\s+/m.test(code)) throw new Error(`Unprocessed export remains in ${id}`);

    const exportAssignments = exportNames.map((name) => `exports.${name} = ${name};`).join('\n    ');
    ctx.modules.set(id, { code, exportAssignments, exportNames });
    // A dependency can register after the importer in source order; ids are stable.
    if (ctx.order.indexOf(id) === -1) ctx.order.push(id);
    return id;
}

function build() {
    const ctx = {
        visited: new Set(),
        modules: new Map(),
        order: [],
        externals: new Map(),
        hoisted: [],
    };
    collectModule(entryFile, ctx);
    // Re-collect to guarantee deterministic registration order (dependencies first).
    const ordered = [...ctx.modules.keys()];

    let output = '';
    output += '/* AutoDirector — bundled single-file SillyTavern extension. Generated by scripts/build.js. */\n';
    output += '/* Do not edit dist/index.js directly; edit src/* and run `npm run build`. */\n';
    if (ctx.hoisted.length) output += `\n${ctx.hoisted.join('\n')}\n`;
    output += '\nconst __ad_modules = {\n';
    for (const id of ordered) {
        const mod = ctx.modules.get(id);
        output += `  ${JSON.stringify(id)}: function(module, exports, __require) {\n`;
        output += `    "use strict";\n`;
        output += mod.code.split('\n').map((line) => (line ? `    ${line}` : '')).join('\n');
        output += `\n    ${mod.exportAssignments}\n`;
        output += '  }';
        output += ordered[ordered.length - 1] === id ? '\n' : ',\n';
    }
    output += '};\n\n';
    output += 'const __ad_cache = Object.create(null);\n';
    output += 'function __require(id) {\n';
    output += '  if (__ad_cache[id]) return __ad_cache[id].exports;\n';
    output += '  const factory = __ad_modules[id];\n';
    output += '  if (!factory) throw new Error("AutoDirector bundle: missing module " + id);\n';
    output += '  const module = { exports: {} };\n';
    output += '  __ad_cache[id] = module;\n';
    output += '  factory(module, module.exports, __require);\n';
    output += '  return module.exports;\n';
    output += '}\n\n';
    output += '__require("index.js");\n';

    fs.mkdirSync(distDir, { recursive: true });
    fs.writeFileSync(outFile, output, 'utf8');

    const raw = Buffer.byteLength(output);
    const gzip = zlib.gzipSync(Buffer.from(output)).length;
    console.log(`[AutoDirector] bundled ${ordered.length} modules -> dist/index.js`);
    console.log(`[AutoDirector] raw ${raw} bytes (${(raw / 1024).toFixed(1)} KB), gzip ${gzip} bytes (${(gzip / 1024).toFixed(1)} KB)`);
    console.log(`[AutoDirector] host imports: ${[...ctx.externals.keys()].join(', ') || '(none)'}`);
    console.log(`[AutoDirector] external imports: ${ctx.externals.size}; local modules: ${ordered.join(', ')}`);
}

try {
    build();
} catch (e) {
    console.error('[AutoDirector] build failed:', e.stack || e.message);
    process.exit(1);
}
