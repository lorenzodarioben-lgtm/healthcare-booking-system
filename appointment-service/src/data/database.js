const { Pool } = require("pg");

function createPool(config) {
  return new Pool(config);
}

module.exports = { createPool };
