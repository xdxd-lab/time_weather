// Selected 2027 maxima. Times are UTC. Eclipse maxima use UTC, not the
// dynamical time in NASA's decade tables. No local visibility is inferred.
const meteor = "https://www.imo.net/files/data/calendar/cal2027.pdf";
const eclipse = "https://www.timeanddate.com/eclipse/";
const table = [
  [
    "01-04T03:25",
    "象限儀座流星雨",
    "北半球較易觀測，極大時間為估計值。",
    meteor + "#page=4",
  ],
  [
    "02-06T15:59:39",
    "日環食",
    "阿根廷部分地區可見環食，其他地區請查閱食帶圖。",
    eclipse + "solar/2027-february-6",
  ],
  [
    "02-20T23:12:53",
    "半影月食",
    "美洲、歐洲、非洲與亞洲部分地區可見。",
    eclipse + "lunar/2027-february-20",
  ],
  [
    "07-18T16:02:59",
    "半影月食",
    "亞洲、澳洲與太平洋部分地區可見，亮度變化極小。",
    eclipse + "lunar/2027-july-18",
  ],
  [
    "08-02T10:06:41",
    "日全食",
    "全食帶經過南歐、北非與阿拉伯半島。",
    eclipse + "solar/2027-august-2",
  ],
  [
    "08-13T08:00",
    "英仙座流星雨",
    "北半球較易觀測，月光可能影響能見度。",
    meteor + "#page=11",
    "08-13T10:00",
  ],
  [
    "08-17T07:13:51",
    "半影月食",
    "太平洋與美洲部分地區可見。",
    eclipse + "lunar/2027-august-17",
  ],
  [
    "12-14T20:00",
    "雙子座流星雨",
    "極大時間為估計值，實際數量受月光及天氣影響。",
    meteor + "#page=14",
  ],
  [
    "12-23T04:00",
    "小熊座流星雨",
    "北半球較易觀測，極大時間為估計值。",
    meteor + "#page=14",
  ],
];
const utc = (value) => Date.parse("2027-" + value + "Z");
export const almanac = table.map(([when, title, region, url, end = when]) => ({
  title,
  region,
  url,
  time: utc(when),
  end: utc(end),
  source: url.startsWith(meteor) ? "IMO" : "timeanddate",
  kind: "almanac",
  category: "astro",
}));
