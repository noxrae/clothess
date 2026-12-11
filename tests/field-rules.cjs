/* The rules three forms share: phone, PIN code, field caps.
   Pure functions, so this needs no browser -- run it with `node`. */
const { pathToFileURL } = require('node:url');
const { join } = require('node:path');

let fails = 0;
const ok = (name) => console.log('  PASS  ' + name);
const bad = (name, got) => { fails++; console.log('  FAIL  ' + name + '  (got ' + JSON.stringify(got) + ')'); };
const eq = (name, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? ok(name) : bad(name + ' -> expected ' + JSON.stringify(want), got));

(async () => {
  const url = pathToFileURL(join(__dirname, '..', 'assets', 'js', 'field-rules.js')).href;
  const { normalisePhone, validPin, MAXLEN, capField } = await import(url);

  console.log('\nphone -- accepted, and normalised to ten bare digits');
  eq('plain 10 digits', normalisePhone('9876543210'), '9876543210');
  eq('+91 with spaces', normalisePhone('+91 98765 43210'), '9876543210');
  eq('91 prefix, no plus', normalisePhone('919876543210'), '9876543210');
  eq('trunk 0', normalisePhone('09876543210'), '9876543210');
  eq('dashes and brackets', normalisePhone('(98765)-43210'), '9876543210');
  eq('starts 6', normalisePhone('6000000000'), '6000000000');

  console.log('\nphone -- refused');
  [['empty', ''], ['null', null], ['nine digits', '987654321'],
   ['eleven digits', '98765432109'], ['starts 5', '5876543210'],
   ['starts 0 at ten', '0876543210'], ['all zeroes', '0000000000'],
   ['letters', 'nine eight seven'], ['US number', '+1 415 555 0123']
  ].forEach(([name, v]) => eq(name, normalisePhone(v), null));

  console.log('\nPIN code');
  [['110001 Delhi', '110001'], ['600001 Chennai', '600001'],
   ['682001 Kochi', '682001'], ['900000 army post', '900000']
  ].forEach(([name, v]) => eq(name, validPin(v), true));
  [['000000 -- the reported bug', '000000'], ['leading zero', '012345'],
   ['five digits', '11000'], ['seven digits', '1100011'],
   ['empty', ''], ['spaces only', '   '], ['letters', '11000A'],
   ['decimal', '11000.'], ['negative', '-11000']
  ].forEach(([name, v]) => eq(name, validPin(v), false));

  console.log('\nlength caps');
  const cap = (name) => {
    const seen = {};
    capField({ setAttribute: (k, v) => { seen[k] = v; } }, name);
    return seen.maxlength;
  };
  eq('full_name capped', cap('full_name'), String(MAXLEN.full_name));
  eq('line1 capped', cap('line1'), String(MAXLEN.line1));
  eq('postal_code capped to 6', cap('postal_code'), '6');
  eq('unknown field left alone', cap('nickname'), undefined);
  eq('every address field has a cap',
    ['full_name', 'phone', 'line1', 'line2', 'city', 'state', 'postal_code', 'country']
      .filter((n) => !MAXLEN[n]), []);
  eq('no cap is absurdly large', Object.values(MAXLEN).filter((n) => n > 200), []);

  console.log(fails ? `\n${fails} FAIL\n` : '\nall pass\n');
  process.exit(fails ? 1 : 0);
})();
