type RichTextSegment =
  | { type: "text"; value: string }
  | { type: "math"; value: string };

type TextToken =
  | { kind: "newline" }
  | { kind: "text"; value: string; width: number; breakable: boolean }
  | { kind: "math"; value: string; width: number };

type FormulaAtom = {
  text: string;
  sub?: string;
  sup?: string;
};

type SvgOptions = {
  width: number;
  height: number;
  fontSize: number;
  color: string;
  align?: "left" | "center";
  bold?: boolean;
  italic?: boolean;
};

const XML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

const GREEK_MAP: Record<string, string> = {
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ε",
  theta: "θ",
  lambda: "λ",
  mu: "μ",
  pi: "π",
  sigma: "σ",
  phi: "φ",
  omega: "ω",
  Delta: "Δ",
  Lambda: "Λ",
  Pi: "Π",
  Sigma: "Σ",
  Omega: "Ω",
};

const COMMAND_MAP: Record<string, string> = {
  cdot: "·",
  times: "×",
  pm: "±",
  leq: "≤",
  geq: "≥",
  neq: "≠",
  approx: "≈",
  rightarrow: "→",
  to: "→",
  leftarrow: "←",
  Rightarrow: "⇒",
  infty: "∞",
  degree: "°",
  quad: " ",
  qquad: "  ",
  hspace: " ",
  ldots: "...",
  left: "",
  right: "",
  DeltaH: "ΔH",
  triangle: "△",
};

function escapeXml(value: string) {
  return value.replace(/[&<>"']/g, (char) => XML_ESCAPES[char] ?? char);
}

function encodeSvg(svg: string) {
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}

function parseBraceContent(source: string, start: number) {
  if (source[start] !== "{") {
    return { value: "", end: start };
  }

  let depth = 0;
  let value = "";
  for (let index = start; index < source.length; index += 1) {
    const char = source[index];
    if (char === "{") {
      if (depth > 0) {
        value += char;
      }
      depth += 1;
      continue;
    }
    if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        return { value, end: index + 1 };
      }
      value += char;
      continue;
    }
    value += char;
  }

  return { value, end: source.length };
}

function parseCommand(source: string, start: number) {
  let index = start + 1;
  if (index >= source.length) {
    return { command: "", end: index };
  }

  if (!/[A-Za-z]/.test(source[index])) {
    return { command: source[index], end: index + 1 };
  }

  while (index < source.length && /[A-Za-z]/.test(source[index])) {
    index += 1;
  }

  return { command: source.slice(start + 1, index), end: index };
}

function latexPlainText(input: string): string {
  let index = 0;
  let output = "";

  while (index < input.length) {
    const char = input[index];

    if (char === "\\") {
      const { command, end } = parseCommand(input, index);
      index = end;

      if (command === "text") {
        const group = input[index] === "{" ? parseBraceContent(input, index) : { value: "", end: index };
        output += latexPlainText(group.value);
        index = group.end;
        continue;
      }

      if (command === "frac") {
        const numerator = input[index] === "{" ? parseBraceContent(input, index) : { value: "", end: index };
        index = numerator.end;
        const denominator = input[index] === "{" ? parseBraceContent(input, index) : { value: "", end: index };
        index = denominator.end;
        output += `${latexPlainText(numerator.value)}/${latexPlainText(denominator.value)}`;
        continue;
      }

      if (command === "xrightarrow") {
        const group = input[index] === "{" ? parseBraceContent(input, index) : { value: "", end: index };
        const label = latexPlainText(group.value);
        output += label ? `${label}→` : "→";
        index = group.end;
        continue;
      }

      output += COMMAND_MAP[command] ?? GREEK_MAP[command] ?? command;
      continue;
    }

    if (char === "{" || char === "}") {
      index += 1;
      continue;
    }

    if (char === "^" || char === "_") {
      index += 1;
      continue;
    }

    output += char;
    index += 1;
  }

  return output.replace(/\s+/g, " ").trim();
}

function parseScript(input: string, start: number) {
  if (input[start] === "{") {
    const group = parseBraceContent(input, start);
    return { value: latexPlainText(group.value), end: group.end };
  }

  if (input[start] === "\\") {
    const { command, end } = parseCommand(input, start);
    let value = COMMAND_MAP[command] ?? GREEK_MAP[command] ?? command;
    let nextIndex = end;
    if (command === "text" && input[nextIndex] === "{") {
      const group = parseBraceContent(input, nextIndex);
      value = latexPlainText(group.value);
      nextIndex = group.end;
    }
    return { value, end: nextIndex };
  }

  return { value: input[start] ?? "", end: start + 1 };
}

function parseBaseToken(input: string, start: number) {
  const char = input[start];

  if (char === "{") {
    const group = parseBraceContent(input, start);
    return { value: latexPlainText(group.value), end: group.end };
  }

  if (char === "\\") {
    const { command, end } = parseCommand(input, start);
    let nextIndex = end;

    if (command === "text") {
      if (input[nextIndex] === "{") {
        const group = parseBraceContent(input, nextIndex);
        return { value: latexPlainText(group.value), end: group.end };
      }
      return { value: "text", end: nextIndex };
    }

    if (command === "frac") {
      const numerator = input[nextIndex] === "{" ? parseBraceContent(input, nextIndex) : { value: "", end: nextIndex };
      nextIndex = numerator.end;
      const denominator = input[nextIndex] === "{" ? parseBraceContent(input, nextIndex) : { value: "", end: nextIndex };
      nextIndex = denominator.end;
      return {
        value: `${latexPlainText(numerator.value)}/${latexPlainText(denominator.value)}`,
        end: nextIndex,
      };
    }

    if (command === "xrightarrow") {
      const group = input[nextIndex] === "{" ? parseBraceContent(input, nextIndex) : { value: "", end: nextIndex };
      return {
        value: "→",
        sup: group.value ? latexPlainText(group.value) : undefined,
        end: group.end,
      };
    }

    return {
      value: COMMAND_MAP[command] ?? GREEK_MAP[command] ?? command,
      end: nextIndex,
    };
  }

  return { value: char, end: start + 1 };
}

function mergeAtoms(atoms: FormulaAtom[]) {
  const merged: FormulaAtom[] = [];
  for (const atom of atoms) {
    const previous = merged[merged.length - 1];
    if (
      previous &&
      !previous.sub &&
      !previous.sup &&
      !atom.sub &&
      !atom.sup &&
      !/\s/.test(previous.text) &&
      !/\s/.test(atom.text) &&
      /[\p{L}\p{N}]/u.test(previous.text[previous.text.length - 1] ?? "") &&
      /[\p{L}\p{N}]/u.test(atom.text[0] ?? "")
    ) {
      previous.text += atom.text;
      continue;
    }
    merged.push(atom);
  }
  return merged;
}

function parseFormulaAtoms(input: string) {
  const atoms: FormulaAtom[] = [];
  let index = 0;

  while (index < input.length) {
    if (/\s/.test(input[index])) {
      atoms.push({ text: " " });
      index += 1;
      continue;
    }

    const base = parseBaseToken(input, index);
    index = base.end;
    const atom: FormulaAtom = { text: base.value, ...("sup" in base ? { sup: base.sup } : {}) };

    while (index < input.length && (input[index] === "_" || input[index] === "^")) {
      const operator = input[index];
      const script = parseScript(input, index + 1);
      if (operator === "_") {
        atom.sub = script.value;
      } else {
        atom.sup = script.value;
      }
      index = script.end;
    }

    atoms.push(atom);
  }

  return mergeAtoms(atoms);
}

function estimateCharWidth(char: string, fontSize: number) {
  if (char === " ") return fontSize * 0.34;
  if (/[A-Z]/.test(char)) return fontSize * 0.66;
  if (/[a-z0-9]/.test(char)) return fontSize * 0.56;
  if (/[\u4E00-\u9FFF]/.test(char)) return fontSize * 1.0;
  return fontSize * 0.48;
}

function estimateTextWidth(text: string, fontSize: number) {
  return Array.from(text).reduce((sum, char) => sum + estimateCharWidth(char, fontSize), 0);
}

function estimateFormulaWidth(formula: string, fontSize: number) {
  return parseFormulaAtoms(formula).reduce((sum, atom) => {
    const baseWidth = estimateTextWidth(atom.text, fontSize);
    const subWidth = atom.sub ? estimateTextWidth(atom.sub, fontSize * 0.56) + fontSize * 0.08 : 0;
    const supWidth = atom.sup ? estimateTextWidth(atom.sup, fontSize * 0.56) + fontSize * 0.08 : 0;
    return sum + Math.max(baseWidth, subWidth, supWidth);
  }, 0);
}

function textTokens(text: string, fontSize: number): TextToken[] {
  const tokens: TextToken[] = [];
  let buffer = "";

  const flush = (breakable = false) => {
    if (!buffer) {
      return;
    }
    tokens.push({
      kind: "text",
      value: buffer,
      width: estimateTextWidth(buffer, fontSize),
      breakable,
    });
    buffer = "";
  };

  for (const char of Array.from(text)) {
    if (char === "\n") {
      flush(true);
      tokens.push({ kind: "newline" });
      continue;
    }

    if (/\s/.test(char)) {
      flush(true);
      tokens.push({
        kind: "text",
        value: char,
        width: estimateTextWidth(char, fontSize),
        breakable: true,
      });
      continue;
    }

    if (/[\u4E00-\u9FFF]/.test(char)) {
      flush(true);
      tokens.push({
        kind: "text",
        value: char,
        width: estimateTextWidth(char, fontSize),
        breakable: true,
      });
      continue;
    }

    if (/[.,;:!?()[\]，。；：！？]/.test(char)) {
      buffer += char;
      flush(true);
      continue;
    }

    buffer += char;
  }

  flush(true);
  return tokens;
}

function segmentTokens(segments: RichTextSegment[], fontSize: number): TextToken[] {
  const tokens: TextToken[] = [];
  for (const segment of segments) {
    if (segment.type === "text") {
      tokens.push(...textTokens(segment.value, fontSize));
      continue;
    }

    tokens.push({
      kind: "math",
      value: segment.value,
      width: estimateFormulaWidth(segment.value, fontSize * 0.94),
    });
  }
  return tokens;
}

export function splitInlineMath(input: string): RichTextSegment[] {
  const segments: RichTextSegment[] = [];
  let buffer = "";
  let math = "";
  let inMath = false;

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    const escaped = index > 0 && input[index - 1] === "\\";

    if (char === "$" && !escaped) {
      if (inMath) {
        if (buffer) {
          segments.push({ type: "text", value: buffer });
          buffer = "";
        }
        segments.push({ type: "math", value: math });
        math = "";
      }
      inMath = !inMath;
      continue;
    }

    if (inMath) {
      math += char;
    } else {
      buffer += char;
    }
  }

  if (inMath) {
    buffer += `$${math}`;
  }
  if (buffer) {
    segments.push({ type: "text", value: buffer });
  }

  return segments.length ? segments : [{ type: "text", value: input }];
}

export function containsInlineMath(input: string) {
  return splitInlineMath(input).some((segment) => segment.type === "math" && segment.value.trim().length > 0);
}

export function toPlainTextWithInlineMath(input: string) {
  return splitInlineMath(input)
    .map((segment) => (segment.type === "math" ? latexPlainText(segment.value) : segment.value))
    .join("")
    .replace(/\s+\n/g, "\n")
    .replace(/\n\s+/g, "\n")
    .trim();
}

function buildLines(tokens: TextToken[], maxWidth: number) {
  const lines: Array<{ items: Array<Extract<TextToken, { kind: "text" | "math" }>>; width: number }> = [];
  let current: Array<Extract<TextToken, { kind: "text" | "math" }>> = [];
  let width = 0;

  const pushLine = () => {
    lines.push({ items: current, width });
    current = [];
    width = 0;
  };

  for (const token of tokens) {
    if (token.kind === "newline") {
      pushLine();
      continue;
    }

    const nextWidth = width + token.width;
    if (current.length > 0 && nextWidth > maxWidth) {
      pushLine();
      if (token.kind === "text" && token.value.trim() === "") {
        continue;
      }
    }

    current.push(token);
    width += token.width;
  }

  if (current.length > 0 || lines.length === 0) {
    pushLine();
  }

  return lines;
}

function renderFormula(formula: string, x: number, baselineY: number, fontSize: number, color: string) {
  const atoms = parseFormulaAtoms(formula);
  let cursor = x;
  let markup = "";

  for (const atom of atoms) {
    const baseWidth = estimateTextWidth(atom.text, fontSize);
    const subSize = fontSize * 0.56;
    const supSize = fontSize * 0.56;

    if (atom.text.trim()) {
      markup += `<text x="${cursor.toFixed(2)}" y="${baselineY.toFixed(2)}" font-family="Cambria Math, Cambria, Times New Roman, serif" font-size="${fontSize.toFixed(2)}" fill="${color}">${escapeXml(atom.text)}</text>`;
    }
    if (atom.sup) {
      markup += `<text x="${(cursor + baseWidth * 0.84).toFixed(2)}" y="${(baselineY - fontSize * 0.45).toFixed(2)}" font-family="Cambria Math, Cambria, Times New Roman, serif" font-size="${supSize.toFixed(2)}" fill="${color}">${escapeXml(atom.sup)}</text>`;
    }
    if (atom.sub) {
      markup += `<text x="${(cursor + baseWidth * 0.84).toFixed(2)}" y="${(baselineY + fontSize * 0.32).toFixed(2)}" font-family="Cambria Math, Cambria, Times New Roman, serif" font-size="${subSize.toFixed(2)}" fill="${color}">${escapeXml(atom.sub)}</text>`;
    }

    const subWidth = atom.sub ? estimateTextWidth(atom.sub, subSize) * 0.75 : 0;
    const supWidth = atom.sup ? estimateTextWidth(atom.sup, supSize) * 0.75 : 0;
    cursor += Math.max(baseWidth, subWidth, supWidth) + fontSize * 0.06;
  }

  return { markup, width: cursor - x };
}

export function buildRichTextSvgDataUri(text: string, options: SvgOptions) {
  const paddingX = options.fontSize * 0.4;
  const paddingY = options.fontSize * 0.45;
  const contentWidth = Math.max(options.width - paddingX * 2, options.fontSize * 4);
  const segments = splitInlineMath(text);
  const tokens = segmentTokens(segments, options.fontSize);
  const lines = buildLines(tokens, contentWidth);
  const lineHeight = options.fontSize * 1.45;
  const contentHeight = Math.max(options.height, lines.length * lineHeight + paddingY * 2);
  const fontWeight = options.bold ? "700" : "400";
  const fontStyle = options.italic ? "italic" : "normal";
  const fill = options.color.startsWith("#") ? options.color : `#${options.color}`;

  let markup = "";
  lines.forEach((line, lineIndex) => {
    const baseX =
      options.align === "center"
        ? Math.max(paddingX, (options.width - line.width) / 2)
        : paddingX;
    const baselineY = paddingY + options.fontSize + lineIndex * lineHeight;
    let cursor = baseX;

    for (const item of line.items) {
      if (item.kind === "text") {
        if (item.value.trim()) {
          markup += `<text x="${cursor.toFixed(2)}" y="${baselineY.toFixed(2)}" font-family="Aptos, Segoe UI, Microsoft YaHei, sans-serif" font-size="${options.fontSize.toFixed(2)}" font-weight="${fontWeight}" font-style="${fontStyle}" fill="${fill}">${escapeXml(item.value)}</text>`;
        }
        cursor += item.width;
        continue;
      }

      const formula = renderFormula(item.value, cursor, baselineY, options.fontSize * 0.94, fill);
      markup += formula.markup;
      cursor += formula.width;
    }
  });

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(options.width)}" height="${Math.ceil(contentHeight)}" viewBox="0 0 ${Math.ceil(options.width)} ${Math.ceil(contentHeight)}">
      <rect x="0" y="0" width="${Math.ceil(options.width)}" height="${Math.ceil(contentHeight)}" fill="rgba(255,255,255,0)" />
      ${markup}
    </svg>
  `.trim();

  return encodeSvg(svg);
}
