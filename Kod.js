/**
 * Matches a value against a Business Central-style filter.
 * Supported: ..  *  ?  |  &  ( )  <  >  <=  >=  <>  =  '' (blank)  'quoted text'  @ (case-insensitive)
 *
 * @param {A1} value        Value to test (cell or range).
 * @param {B1} pattern      BC filter, e.g. "125-*", "a..b", "<>''&<>10000", "A*|B*".
 * @param {boolean} caseSensitive Optional. Default FALSE (BC is case-insensitive).
 * @return {boolean} TRUE if the value matches the filter.
 * @customfunction
 */
function BCMATCH(value, pattern, caseSensitive) {
  if (Array.isArray(value)) {
    var f = compile_(pattern, caseSensitive);
    return value.map(function (row) {
      return row.map(function (v) { return f(v); });
    });
  }
  return compile_(pattern, caseSensitive)(value);
}

/**
 * For each value, returns the answer of the first pattern that matches it
 * (patterns are tried in order; empty patterns and empty answers are skipped).
 * Returns "" when nothing matches.
 * Replaces the MAP/LAMBDA/FILTER construct; patterns are compiled once.
 *
 * @param {A2:A} values    Values to look up (column or range).
 * @param {Arkusz6!A2:A} patterns BC filters, one per row.
 * @param {Arkusz6!B2:B} answers  Answer for each pattern (same row order).
 * @param {boolean} caseSensitive Optional. Default FALSE.
 * @return {any[][]} Column of answers, same shape as values.
 * @customfunction
 */
function BCLOOKUP(values, patterns, answers, caseSensitive) {
  if (!Array.isArray(values)) values = [[values]];
  var pats = flat_(patterns), ans = flat_(answers), rules = [];
  for (var i = 0; i < pats.length; i++) {
    var p = pats[i], a = ans[i];
    if (p === '' || p == null || a === '' || a == null) continue;
    rules.push({ test: compile_(p, caseSensitive), answer: a });
  }

  var last = -1;                                    // skip trailing empty rows of open ranges like A2:A
  values.forEach(function (row, i) {
    if (row.some(function (v) { return v !== '' && v != null; })) last = i;
  });

  var memo = {};                                    // duplicate values are resolved once
  return values.map(function (row, i) {
    return row.map(function (v) {
      if (i > last) return '';
      var key = typeof v + ':' + v;
      if (memo.hasOwnProperty(key)) return memo[key];
      var res = '';
      for (var r = 0; r < rules.length; r++) {
        if (rules[r].test(v)) { res = rules[r].answer; break; }
      }
      return (memo[key] = res);
    });
  });
}

function flat_(x) { return Array.isArray(x) ? [].concat.apply([], x) : [x]; }

/* ---------- compiler: pattern -> function(value) ---------- */

function compile_(pattern, caseSensitive) {
  if (Array.isArray(pattern)) pattern = pattern[0][0];
  var cs = caseSensitive === true;
  var p = String(pattern == null ? '' : pattern).trim();
  if (p.charAt(0) === '@') { cs = false; p = p.slice(1); }
  if (p === '') return function () { return true; };   // empty filter = no filter
  var f = compileOr_(p, cs);
  return function (value) { return f(value == null ? '' : String(value)); };
}

function splitTop_(s, sep) {
  var parts = [], depth = 0, inQ = false, cur = '';
  for (var i = 0; i < s.length; i++) {
    var c = s.charAt(i);
    if (c === "'") inQ = !inQ;
    else if (!inQ) {
      if (c === '(') depth++;
      else if (c === ')') depth--;
      else if (c === sep && depth === 0) { parts.push(cur); cur = ''; continue; }
    }
    cur += c;
  }
  parts.push(cur);
  return parts;
}

function compileOr_(s, cs) {
  var fs = splitTop_(s, '|').map(function (p) { return compileAnd_(p, cs); });
  return fs.length === 1 ? fs[0] : function (v) {
    for (var i = 0; i < fs.length; i++) if (fs[i](v)) return true;
    return false;
  };
}

function compileAnd_(s, cs) {
  var fs = splitTop_(s, '&').map(function (p) { return compileTerm_(p.trim(), cs); });
  return fs.length === 1 ? fs[0] : function (v) {
    for (var i = 0; i < fs.length; i++) if (!fs[i](v)) return false;
    return true;
  };
}

function compileTerm_(t, cs) {
  if (t.charAt(0) === '(') {                       // (...) spanning the whole term?
    var depth = 0, inQ = false;
    for (var i = 0; i < t.length; i++) {
      var c = t.charAt(i);
      if (c === "'") inQ = !inQ;
      else if (!inQ) {
        if (c === '(') depth++;
        else if (c === ')' && --depth === 0) {
          if (i === t.length - 1) return compileOr_(t.slice(1, -1), cs);
          break;
        }
      }
    }
  }
  return compileLeaf_(t, cs);
}

/* ---------- single condition ---------- */

function compileLeaf_(t, cs) {
  var m = t.match(/^(<>|<=|>=|<|>|=)?\s*([\s\S]*)$/);
  var op = m[1] || '', body = m[2];

  if (op === '') {
    var d = indexOutsideQuotes_(body, '..');
    if (d >= 0) {                                   // range a..b, ..b, a..
      var lo = unquote_(body.slice(0, d)), hi = unquote_(body.slice(d + 2));
      return function (v) {
        return (lo === '' || cmp_(v, lo, cs) >= 0) && (hi === '' || cmp_(v, hi, cs) <= 0);
      };
    }
  }
  var arg = unquote_(body);
  if (op === '<')  return function (v) { return cmp_(v, arg, cs) <  0; };
  if (op === '>')  return function (v) { return cmp_(v, arg, cs) >  0; };
  if (op === '<=') return function (v) { return cmp_(v, arg, cs) <= 0; };
  if (op === '>=') return function (v) { return cmp_(v, arg, cs) >= 0; };

  var re = wildcardRe_(body, cs);                   // '', '=' , '<>'
  return op === '<>' ? function (v) { return !re.test(v); }
                     : function (v) { return re.test(v); };
}

function wildcardRe_(body, cs) {
  var re = '', inQ = false;
  for (var i = 0; i < body.length; i++) {
    var c = body.charAt(i);
    if (c === "'") { inQ = !inQ; continue; }
    if (c === '*') re += '[\\s\\S]*';
    else if (c === '?') re += '[\\s\\S]';
    else re += c.replace(/[.+^${}()|[\]\\\/-]/g, '\\$&');
  }
  return new RegExp('^' + re + '$', cs ? '' : 'i');
}

function cmp_(a, b, cs) {
  var na = a.trim() !== '' && isFinite(a), nb = b.trim() !== '' && isFinite(b);
  if (na && nb) return Number(a) - Number(b);       // numeric when both are numbers
  if (!cs) { a = a.toLowerCase(); b = b.toLowerCase(); }
  return a < b ? -1 : a > b ? 1 : 0;                // otherwise text order
}

function unquote_(s) { return s.trim().replace(/'/g, ''); }

function indexOutsideQuotes_(s, needle) {
  var inQ = false;
  for (var i = 0; i < s.length; i++) {
    if (s.charAt(i) === "'") inQ = !inQ;
    else if (!inQ && s.substr(i, needle.length) === needle) return i;
  }
  return -1;
}
