// The tests that use this describe the older direct table way (switch W1_CT off): their pretend server gives data only from the tables.
// They keep testing that way after the switch is turned on. The switched-on way is tested in closed-tables.test.mjs.
export function oldTables(file, body) {
  return String(file).endsWith('index.html') ? String(body).replace('const W1_CT = { flag: true,', 'const W1_CT = { flag: false,') : body;
}
