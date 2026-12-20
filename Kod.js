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
    // Open-ended ranges like B2:B contain trailing empty rows: leave those blank
    var last = -1;
    value.forEach(function (row, i) {
      if (row.some(function (v) { return v !== '' && v != null; })) last = i;
    });
    return value.map(function (row, i) {
      return row.map(function (v) {
        return i > last ? '' : BCMATCH(v, pattern, caseSensitive);
      });
    });
  }
  if (Array.isArray(pattern)) pattern = pattern[0][0];

  var cs = caseSensitive === true;
  var p = String(pattern == null ? '' : pattern).trim();
  if (p.charAt(0) === '@') { cs = false; p = p.slice(1); }
  if (p === '') return true;                       // empty filter = no filter
  var v = value == null ? '' : String(value);

  return evalOr_(p, v, cs);
}

/* ---------- parser ---------- */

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

function evalOr_(s, v, cs) {
  return splitTop_(s, '|').some(function (p) { return evalAnd_(p, v, cs); });
}

function evalAnd_(s, v, cs) {
  return splitTop_(s, '&').every(function (p) { return evalTerm_(p.trim(), v, cs); });
}

function evalTerm_(t, v, cs) {
  if (t.charAt(0) === '(') {                       // (...) spanning the whole term?
    var depth = 0, inQ = false;
    for (var i = 0; i < t.length; i++) {
      var c = t.charAt(i);
      if (c === "'") inQ = !inQ;
      else if (!inQ) {
        if (c === '(') depth++;
        else if (c === ')' && --depth === 0) {
          if (i === t.length - 1) return evalOr_(t.slice(1, -1), v, cs);
          break;
        }
      }
    }
  }
  return leaf_(t, v, cs);
}

/* ---------- single condition ---------- */

function leaf_(t, v, cs) {
  var m = t.match(/^(<>|<=|>=|<|>|=)?\s*([\s\S]*)$/);
  var op = m[1] || '', body = m[2];

  if (op === '') {
    var d = indexOutsideQuotes_(body, '..');
    if (d >= 0) {                                   // range a..b, ..b, a..
      var lo = unquote_(body.slice(0, d)), hi = unquote_(body.slice(d + 2));
      return (lo === '' || cmp_(v, lo, cs) >= 0) && (hi === '' || cmp_(v, hi, cs) <= 0);
    }
  }
  if (op === '<')  return cmp_(v, unquote_(body), cs) <  0;
  if (op === '>')  return cmp_(v, unquote_(body), cs) >  0;
  if (op === '<=') return cmp_(v, unquote_(body), cs) <= 0;
  if (op === '>=') return cmp_(v, unquote_(body), cs) >= 0;

  var hit = wildcardRe_(body, cs).test(v);          // '', '=' , '<>'
  return op === '<>' ? !hit : hit;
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
