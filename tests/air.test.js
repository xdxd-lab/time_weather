import assert from "node:assert/strict";
import { it } from "node:test";
import { airCity, airLevel, airReading } from "../src/air.js";
import { airCities } from "../src/air-cities.js";
import data from "../src/air-data.js";

const hour = 3600000;
const start = Date.UTC(2026, 11, 26);
const id = "geo-1668341";

it("matches only allowlisted search IDs and the explicit Taipei fallback", () => {
  assert.equal(airCities.length, 17);
  assert.equal(new Set(airCities.map((city) => city.id)).size, 17);
  assert.equal(airCity({ source: "default", id: "default-taipei" }).id, id);
  for (const city of airCities) {
    assert.equal(airCity({ source: "search", id: city.id }), city);
    assert.equal(airCity({ source: "device", id: city.id }), undefined);
    assert.equal(data.cities[city.id].aqi.length, 48);
    assert.equal(data.cities[city.id].pm25.length, 48);
  }
  for (const bad of [
    "default-taipei",
    "geo-25.05,121.53",
    "geo-16683410",
    "geo-1819730",
    "geo-1880251",
    "__proto__",
  ]) {
    assert.equal(airCity({ source: "search", id: bad }), undefined);
  }
  assert.equal(airCity({ source: "default", id }), undefined);
  assert.equal(
    airCity({ source: "search", id: "geo-1880252" }).timezone,
    "Asia/Singapore",
  );
});

it("labels each US AQI boundary", () => {
  assert.deepEqual(
    [0, 50, 51, 100, 101, 150, 151, 200, 201, 300, 301].map(airLevel),
    [
      "良好",
      "良好",
      "普通",
      "普通",
      "對敏感族群不健康",
      "對敏感族群不健康",
      "不健康",
      "不健康",
      "非常不健康",
      "非常不健康",
      "危害",
    ],
  );
});

it("uses UTC hour boundaries and preserves zero and independent gaps", () => {
  const aqi = Array(48).fill(null);
  const pm25 = Array(48).fill(null);
  aqi[0] = 0;
  pm25[0] = 0;
  aqi[1] = 50.5;
  pm25[2] = 3.25;
  const snapshot = {
    start,
    updated: start + 123,
    cities: { [id]: { aqi, pm25 } },
  };
  const read = (offset) => airReading(snapshot, id, start + offset);
  assert.deepEqual(read(hour - 1), {
    aqi: 0,
    pm25: 0,
    time: start,
    updated: start + 123,
    status: "",
  });
  assert.equal(read(hour).aqi, 51);
  assert.match(read(hour).status, /PM2.5/);
  assert.equal(read(2 * hour).pm25, 3.3);
  assert.match(read(2 * hour).status, /AQI/);
  assert.match(read(3 * hour).status, /沒有/);
  assert.match(read(24 * hour + 122).status, /沒有/);
  assert.deepEqual(read(24 * hour + 123), {
    updated: start + 123,
    status: "空品快照已過期，僅顯示 24 小時內的資料。",
  });
  assert.match(read(0).status, /無法/);
  assert.match(
    airReading(snapshot, "geo-unknown", start + hour).status,
    /無法/,
  );
  assert.match(
    airReading({ ...snapshot, start: start - 48 * hour }, id, start + hour)
      .status,
    /過期/,
  );
  assert.match(
    airReading({ ...snapshot, start: start + 1 }, id, start + hour).status,
    /無法/,
  );
  aqi[0] = "5";
  pm25[0] = -1;
  assert.match(read(hour - 1).status, /沒有/);
});
