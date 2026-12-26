/**
 * Write docs/feature-reference.md from the types a feature meets, or, with --check, say whether it is out of date.
 * Writing it also puts it and docs/build-a-feature.md into the skill the Python package carries.
 *
 * It starts at `Feature` and follows every type it names; a layer's description comes from the schema that checks it.
 *   node scripts/feature-reference.mjs [--check]
 */
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import ts from 'typescript';
import { build } from 'vite';

const web = resolve(import.meta.dirname, '..'), src = resolve(web, 'src');
const output = resolve(web, '../docs/feature-reference.md');
const LAYERS = resolve(src, 'engine/layers');
/** Types that are not followed: those the schema gives, `api.shapes`, whose functions have a section of their own, and the saved scene with the viewer's settings, which have documents of their own. */
const NOT_FOLLOWED = new Set(['LayerDescription', 'LayerPatch', 'AtomChannel', 'Shapes', 'SceneDocument', 'Settings']);

/** What only a feature as large as the built-in cavities needs, in a section after the rest. */
const LARGER = ['SceneAccess', 'Ui', 'Controls', 'FeaturePage', 'Describe', 'HeldRun', 'AgentAnswers', 'Work'];

const { config } = ts.readConfigFile(resolve(web, 'tsconfig.json'), ts.sys.readFile);
const { options } = ts.parseJsonConfigFileContent({ ...config, include: [] }, ts.sys, web);
const program = ts.createProgram([resolve(src, 'feature/types.ts'), resolve(LAYERS, 'schema.ts')], options);
const checker = program.getTypeChecker();

/** A declaration's text from its comment on, without `export`. */
const textOf = (node, end = node.end) => {
  const file = node.getSourceFile().text;
  const [comment] = (ts.getLeadingCommentRanges(file, node.pos) ?? []).slice(-1);
  const said = comment && file.startsWith('/**', comment.pos) ? `${file.slice(comment.pos, comment.end)}\n` : '';
  return said + file.slice(node.getStart(), end).replace(/^export (default )?/, '').trimEnd();
};

/** A type as it is written, or, where it is worked out from a value, as it comes out. */
function declarationOf(node) {
  if (!ts.isTypeAliasDeclaration(node) || !/\btypeof\b/.test(node.type.getText())) return textOf(node);
  const type = checker.typeToString(checker.getTypeAtLocation(node), undefined, ts.TypeFormatFlags.InTypeAlias | ts.TypeFormatFlags.NoTruncation);
  return `type ${node.name.text} = ${type};`;
}

/** The types a node names that are declared in cavitas itself. */
function named(node) {
  const found = [];
  const look = (part) => {
    const name = ts.isTypeReferenceNode(part) ? part.typeName : ts.isExpressionWithTypeArguments(part) ? part.expression : null;
    if (name) {
      let symbol = checker.getSymbolAtLocation(name);
      if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
      for (const declared of symbol?.declarations ?? []) {
        if ((ts.isInterfaceDeclaration(declared) || ts.isTypeAliasDeclaration(declared)) && declared.getSourceFile().fileName.startsWith(src)) found.push(declared);
      }
    }
    ts.forEachChild(part, look);
  };
  look(node);
  return found;
}

const shapes = program.getSourceFile(resolve(LAYERS, 'shapes.ts'));
const makers = shapes.statements.filter((each) => ts.isFunctionDeclaration(each) && each.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword));
const headOf = (maker) => ({ text: `${textOf(maker, maker.type.end)};`, types: [...maker.parameters, maker.type].flatMap(named) });

const seen = new Set();
/** The declarations reached from `starts`, each once, in the order they are met. */
function reached(starts) {
  const listed = [], waiting = [...starts];
  while (waiting.length) {
    const node = waiting.shift();
    if (seen.has(node) || NOT_FOLLOWED.has(node.name.text)) continue;
    seen.add(node);
    listed.push(node);
    waiting.push(...named(node));
  }
  return listed;
}
const types = program.getSourceFile(resolve(src, 'feature/types.ts'));
const exported = new Map(checker.getExportsOfModule(checker.getSymbolAtLocation(types)).map((symbol) => [symbol.name, (symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol).declarations[0]]));
const block = (texts) => `\`\`\`ts\n${texts.join('\n\n')}\n\`\`\`\n`;

/** The schema's own objects, loaded as the viewer loads them. */
const bundle = await build({
  configFile: false, logLevel: 'error',
  plugins: [{ name: 'schemas', resolveId: (id) => (id.endsWith('schemas') ? '\0schemas' : null), load: (id) => (id === '\0schemas' ? ['values', 'primitives', 'presentation', 'schema'].map((file) => `export * from ${JSON.stringify(resolve(LAYERS, `${file}.ts`))};`).join('\n') : null) }],
  build: { write: false, minify: false, lib: { entry: 'schemas', formats: ['es'] } },
});
const [{ output: [{ code }] }] = [bundle].flat();
const schemas = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

/** What each named schema is called where another holds it. */
const called = new Map(Object.entries({
  Anchor: 'AnchorSchema', Anchors: 'AnchorsSchema', Numbers: 'FloatArraySchema', Paint: 'PaintSchema', Style: 'StyleSchema', Legend: 'LegendSchema', Palette: 'PaletteSchema',
  Mapping: 'ColorMappingSchema', Resource: 'ResourceSchema', Primitive: 'PrimitiveSchema', AtomChannel: 'AtomChannelSchema', Chart: 'ChartSchema', Frame: 'FramePayloadSchema',
  LabelEntry: 'LabelEntrySchema', Time: 'TimeSchema', Window: 'WindowSchema', Field: 'FieldSchema',
}).map(([name, schema]) => [schemas[schema], name]));
called.set(schemas.SeriesPrimitiveSchema, 'Primitive & { parents: string[] }');
for (const schema of ['PositiveArraySchema', 'UnitArraySchema', 'IndexArraySchema', 'IntegerArraySchema']) called.set(schemas[schema], 'Numbers');

const typeOf = (schema, depth = 0) => called.get(schema) ?? shapeOf(schema, depth);
const union = (parts) => [...new Set(parts)].join(' | ');
function shapeOf(schema, depth) {
  const { def } = schema._zod;
  switch (def.type) {
    case 'object': {
      const members = Object.entries(def.shape).map(([name, member]) => `${name}${member._zod.def.type === 'optional' ? '?' : ''}: ${typeOf(member, depth + 1)}`);
      const line = `{ ${members.join('; ')} }`;
      return depth ? line : `{\n${members.map((member) => `  ${member};`).join('\n')}\n}`;
    }
    case 'union': {
      if (def.options.length === 2 && def.options[1] === schemas.SettingReferenceSchema) return `Setting<${typeOf(def.options[0], depth + 1)}>`;
      const parts = def.options.map((option) => typeOf(option, 1));
      return depth ? union(parts) : `\n  | ${parts.join('\n  | ')}`;
    }
    case 'literal': return union(def.values.map((value) => JSON.stringify(value)));
    case 'enum': return union(Object.values(def.entries).map((value) => JSON.stringify(value)));
    case 'optional': return typeOf(def.innerType, depth);
    case 'nullable': return `${typeOf(def.innerType, depth)} | null`;
    case 'array': {
      const entry = typeOf(def.element, depth + 1);
      return / [|&] /.test(entry) && !/^\{.*\}$/.test(entry) ? `(${entry})[]` : `${entry}[]`;
    }
    case 'tuple': return `[${def.items.map((item) => typeOf(item, depth + 1)).join(', ')}]`;
    case 'record': return `Record<string, ${typeOf(def.valueType, depth + 1)}>`;
    case 'string': return 'string';
    case 'number': return 'number';
    case 'boolean': return 'boolean';
    default: return 'unknown';
  }
}
/** The comment above the schema a type comes from. */
function saidOf(schemaName) {
  for (const file of ['values', 'primitives', 'presentation', 'schema']) {
    for (const statement of program.getSourceFile(resolve(LAYERS, `${file}.ts`)).statements) {
      if (!ts.isVariableStatement(statement) || statement.declarationList.declarations[0].name.text !== schemaName) continue;
      const text = textOf(statement);
      return text.startsWith('/**') ? text.slice(0, text.indexOf('*/') + 3) : '';
    }
  }
  return '';
}
const schemaName = (schema) => Object.entries(schemas).find(([, each]) => each === schema)[0];
const written = (name, schema) => {
  const shape = shapeOf(schema, 0), said = saidOf(schemaName(schema));
  return `${said}${/^\{[^]*\}$/.test(shape) ? `interface ${name} ${shape}` : `type ${name} =${shape.startsWith('\n') ? '' : ' '}${shape};`}`;
};
const description = [written('LayerDescription', schemas.LayerDescriptionSchema), written('LayerPatch', schemas.LayerPatchSchema)];
for (const [schema, name] of called) if (!name.includes('&') && name !== 'Numbers' && name !== 'Anchor') description.push(written(name, schema));

const larger = LARGER.map((name) => exported.get(name));
for (const node of larger) seen.add(node);
const feature = reached([exported.get('Feature')]);
for (const node of larger) seen.delete(node);
const heads = makers.map(headOf);
const shapeTypes = reached(heads.flatMap((head) => head.types));

const text = `# Feature reference

<!-- Written by web/scripts/feature-reference.mjs from the types themselves; change those, then run: pnpm reference -->

Every type a feature meets, as the code declares it. [Build a feature](build-a-feature.md) says how to use them.
The package \`cavitas\` exports \`Feature\` and the types it names, for an editor that checks them. This is \`engineApi\` ${schemas.EngineApiSchema.value}.

## The feature and its \`api\`

${block(feature.map(declarationOf))}
## \`api.shapes\`

Each answers one layer description, to give to \`api.layers.set\`. What stands after \`=\` is what an option is when it is left out. Python has the same makers in \`cavitas.shapes\`, with names in its own style (\`atom_colors\`, \`head_length\`).

${block(heads.map((head) => head.text))}
${block(shapeTypes.map(declarationOf))}
## For larger features

The scene, layers worked out from it, marks and regions, and pages made of the panel's own controls.

${block(reached(larger).map(declarationOf))}
## A layer's description

What the makers answer, and what may be written by hand for what they do not cover: a \`box\`, an \`ellipsoid\`, atoms' size, opacity and visibility, several shapes in one layer, and \`charts\`. \`Setting\`, \`Anchor\` and \`Values\` are above; \`Numbers\` is \`Values\`, or \`{ resource: string }\` in a saved layer. A field no type has is refused by its name.

${block(description)}`;

const place = relative(process.cwd(), output);
if (process.argv.includes('--check')) {
  let held = '';
  try { held = readFileSync(output, 'utf8'); } catch { /* None is out of date too. */ }
  if (held !== text) {
    console.error(`${place} is out of date; run pnpm reference`);
    process.exitCode = 1;
  } else console.log(`${place} is what the types say`);
} else {
  writeFileSync(output, text);
  for (const page of ['build-a-feature.md', 'feature-reference.md']) copyFileSync(resolve(web, '../docs', page), resolve(web, '../cavitas/agent/assets', page));
  console.log(`${place} is written`);
}
