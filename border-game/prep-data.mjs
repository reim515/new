import fs from 'fs';
import * as topojson from 'topojson-client';
import { geoArea, geoDistance, geoBounds } from 'd3-geo';
import polylabel from 'polylabel';
const topo=JSON.parse(fs.readFileSync('node_modules/world-atlas/countries-50m.json'));
const wc=JSON.parse(fs.readFileSync('node_modules/world-countries/countries.json'));
const by=new Map(wc.map(c=>[c.ccn3,c]));
let geoms=topo.objects.countries.geometries;
// merge disputed bits into parents
const mergeInto={'Somaliland':'706','N. Cyprus':'196','Siachen Glacier':'356'};
const polysOf=g=>g.type==='Polygon'?[g.arcs]:g.type==='MultiPolygon'?g.arcs:[];
for(const [name,pid] of Object.entries(mergeInto)){
  const s=geoms.find(g=>g.properties.name===name), p=geoms.find(g=>g.id===pid);
  p.arcs=[...polysOf(p),...polysOf(s)]; p.type='MultiPolygon'; s.drop=true;
}
geoms=geoms.filter(g=>!g.drop && g.properties.name!=='Indian Ocean Ter.');
// re-merge parents so shared arcs disappear: use topojson.mergeArcs
for(const pid of Object.values(mergeInto)){
  const i=geoms.findIndex(g=>g.id===pid);
  const m=topojson.mergeArcs(topo,[{type:'MultiPolygon',arcs:geoms[i].arcs}]);
  geoms[i]={...geoms[i],type:m.type,arcs:m.arcs};
}
// prune far-away polygons (overseas territories): keep pieces within 300 km of the
// main landmass, or within 1500 km if they share a land border (e.g. Alaska, Kaliningrad)
const arcOwners=new Map();
const flat=a=>Array.isArray(a)?a.flatMap(flat):[a<0?~a:a];
for(const g of geoms) for(const a of new Set(flat(g.arcs))) arcOwners.set(a,(arcOwners.get(a)||0)+1);
const polyFeat=(arcs)=>topojson.feature(topo,{type:'Polygon',arcs});
for(const g of geoms){
  const ps=polysOf(g); if(ps.length<2) continue;
  const feats=ps.map(polyFeat), areas=feats.map(f=>geoArea(f));
  const mi=areas.indexOf(Math.max(...areas));
  const samp=f=>{const r=f.geometry.coordinates[0];const st=Math.max(1,Math.floor(r.length/150));return r.filter((_,i)=>i%st===0);};
  const ms=samp(feats[mi]);
  const keep=ps.filter((p,i)=>{ if(i===mi) return true;
    const s=samp(feats[i]); let d=1e9; for(const a of s) for(const b of ms){const x=geoDistance(a,b); if(x<d)d=x;}
    const km=d*6371, shared=flat(p).some(a=>arcOwners.get(a)>1);
    return km<300 || (shared && km<1500); });
  g.type=keep.length===1?'Polygon':'MultiPolygon'; g.arcs=keep.length===1?keep[0]:keep;
}
topo.objects.countries.geometries=geoms;
const nb=topojson.neighbors(geoms);
const out=geoms.map((g,i)=>{
  const c=by.get(g.id); const nm=g.properties.name;
  const f=topojson.feature(topo,g);
  // label point: polylabel on largest polygon
  const polys=f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates;
  let best=polys[0],ba=-1; for(const p of polys){const a=geoArea({type:'Polygon',coordinates:p}); if(a>ba){ba=a;best=p;}}
  const lp=polylabel(best,0.01);
  let ja=c?.translations?.jpn?.common, region=c?.region;
  if(nm==='Kosovo'){ja='コソボ';region='Europe';}
  if(!ja){ja=nm;}
  return {...g, properties:{ja,en:nm,r:region||'',a:+geoArea(f).toFixed(6),lp:[+lp[0].toFixed(3),+lp[1].toFixed(3)],n:nb[i]}};
});
topo.objects.countries.geometries=out;
delete topo.objects.land;
// drop unused arcs? keep simple
fs.writeFileSync('src/world.json',JSON.stringify(topo));
console.log('size',fs.statSync('src/world.json').size, 'with neighbors', out.filter(g=>g.properties.n.length).length);
const fr=out.find(g=>g.properties.en==='France'); console.log(fr.properties.n.map(i=>out[i].properties.ja));
const us=out.find(g=>g.properties.en==='United States of America'); console.log(us.properties.n.map(i=>out[i].properties.ja));
console.log(out.filter(g=>!g.properties.r).map(g=>g.properties.en));
