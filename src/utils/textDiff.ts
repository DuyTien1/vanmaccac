export interface DiffToken {
  type: 'same' | 'added' | 'removed';
  value: string;
}

export interface WordDiffResult {
  tokens: DiffToken[];
  addedWords: number;
  removedWords: number;
  unchangedWords: number;
}

function tokenizeWithWhitespace(text: string): string[] {
  return text.match(/\S+|\s+/g) || [];
}

function isWhitespaceToken(token: string): boolean {
  return /^\s+$/.test(token);
}

function computeLineOrTokenLcs(a: string[], b: string[]): DiffToken[] {
  const m = a.length;
  const n = b.length;

  // Trim common prefix and suffix for O(1) speedup on slightly edited texts
  let prefix = 0;
  while (prefix < m && prefix < n && a[prefix] === b[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < m - prefix &&
    suffix < n - prefix &&
    a[m - 1 - suffix] === b[n - 1 - suffix]
  ) {
    suffix++;
  }

  const out: DiffToken[] = [];
  if (prefix > 0) {
    out.push({ type: 'same', value: a.slice(0, prefix).join('') });
  }

  const midA = a.slice(prefix, m - suffix);
  const midB = b.slice(prefix, n - suffix);

  if (midA.length === 0 && midB.length > 0) {
    out.push({ type: 'added', value: midB.join('') });
  } else if (midB.length === 0 && midA.length > 0) {
    out.push({ type: 'removed', value: midA.join('') });
  } else if (midA.length > 0 && midB.length > 0) {
    // Guard memory/time for very large middle blocks (> 1800 tokens -> diff by paragraph/line first)
    if (midA.length * midB.length > 900_000) {
      const linesA = midA.join('').split(/(\n+)/);
      const linesB = midB.join('').split(/(\n+)/);
      if (linesA.length * linesB.length <= 400_000 && (linesA.length > 1 || linesB.length > 1)) {
        const lineTokens = computeLineOrTokenLcs(linesA, linesB);
        out.push(...lineTokens);
      } else {
        out.push({ type: 'removed', value: midA.join('') });
        out.push({ type: 'added', value: midB.join('') });
      }
    } else {
      const rows = midA.length + 1;
      const cols = midB.length + 1;
      const dp = new Int32Array(rows * cols);

      for (let i = midA.length - 1; i >= 0; i--) {
        for (let j = midB.length - 1; j >= 0; j--) {
          if (midA[i] === midB[j]) {
            dp[i * cols + j] = 1 + dp[(i + 1) * cols + (j + 1)];
          } else {
            const down = dp[(i + 1) * cols + j];
            const right = dp[i * cols + (j + 1)];
            dp[i * cols + j] = down >= right ? down : right;
          }
        }
      }

      let i = 0;
      let j = 0;
      while (i < midA.length && j < midB.length) {
        if (midA[i] === midB[j]) {
          out.push({ type: 'same', value: midA[i] });
          i++;
          j++;
        } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
          out.push({ type: 'removed', value: midA[i] });
          i++;
        } else {
          out.push({ type: 'added', value: midB[j] });
          j++;
        }
      }
      while (i < midA.length) {
        out.push({ type: 'removed', value: midA[i++] });
      }
      while (j < midB.length) {
        out.push({ type: 'added', value: midB[j++] });
      }
    }
  }

  if (suffix > 0) {
    out.push({ type: 'same', value: a.slice(m - suffix).join('') });
  }

  // Merge adjacent tokens of the same type for clean rendering
  const merged: DiffToken[] = [];
  for (const tok of out) {
    if (!tok.value) continue;
    const last = merged[merged.length - 1];
    if (last && last.type === tok.type) {
      last.value += tok.value;
    } else {
      merged.push({ ...tok });
    }
  }
  return merged;
}

export function computeWordDiff(oldText: string, newText: string): WordDiffResult {
  const cleanOld = oldText.replace(/\r\n?/g, '\n');
  const cleanNew = newText.replace(/\r\n?/g, '\n');

  if (cleanOld === cleanNew) {
    const words = cleanOld.trim() ? cleanOld.trim().split(/\s+/).length : 0;
    return {
      tokens: cleanOld ? [{ type: 'same', value: cleanOld }] : [],
      addedWords: 0,
      removedWords: 0,
      unchangedWords: words,
    };
  }

  const tokensA = tokenizeWithWhitespace(cleanOld);
  const tokensB = tokenizeWithWhitespace(cleanNew);
  const tokens = computeLineOrTokenLcs(tokensA, tokensB);

  let addedWords = 0;
  let removedWords = 0;
  let unchangedWords = 0;

  for (const tok of tokens) {
    const subTokens = tokenizeWithWhitespace(tok.value).filter((t) => !isWhitespaceToken(t));
    if (tok.type === 'added') addedWords += subTokens.length;
    else if (tok.type === 'removed') removedWords += subTokens.length;
    else unchangedWords += subTokens.length;
  }

  return {
    tokens,
    addedWords,
    removedWords,
    unchangedWords,
  };
}
