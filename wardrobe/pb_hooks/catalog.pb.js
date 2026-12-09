/// <reference path="../pb_data/types.d.ts" />

// Tidy and check variants and products before they are saved, from the admin or the API.
onRecordCreate((e) => {
  require(`${__hooks}/lib/validate.js`).variant(e.app, e.record);
  e.next();
}, "variants");

onRecordUpdate((e) => {
  require(`${__hooks}/lib/validate.js`).variant(e.app, e.record);
  e.next();
}, "variants");

onRecordCreate((e) => {
  require(`${__hooks}/lib/validate.js`).product(e.record);
  e.next();
}, "products");

onRecordUpdate((e) => {
  require(`${__hooks}/lib/validate.js`).product(e.record);
  e.next();
}, "products");
