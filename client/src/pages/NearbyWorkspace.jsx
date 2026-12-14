import { useState } from 'react';
import { ArrowUpRight, CircleHelp, MapPin, Phone, ShieldCheck, Stethoscope } from 'lucide-react';
import { MapContainer, TileLayer, CircleMarker, Popup } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';

async function api(path){
  const response=await fetch(`/api${path}`,{credentials:'include'});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.error||'Nearby search failed.');
  return data;
}

export default function NearbyWorkspace(){
  const [items,setItems]=useState([]),[center,setCenter]=useState(null),[lat,setLat]=useState(''),[lon,setLon]=useState(''),[radius,setRadius]=useState('8000'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[view,setView]=useState('list');

  async function search(latitude,longitude){
    setError('');setBusy(true);
    try{
      const data=await api(`/nearby?lat=${encodeURIComponent(latitude)}&lon=${encodeURIComponent(longitude)}&radius=${encodeURIComponent(radius)}`);
      setItems(data.items);setCenter({lat:Number(latitude),lon:Number(longitude)});
      setNotice(data.notice);setLat(Number(latitude).toFixed(5));setLon(Number(longitude).toFixed(5));
    }catch(e){setError(e.message);setItems([])}finally{setBusy(false)}
  }
  function useLocation(){
    if(!navigator.geolocation){setError('Location is not supported in this browser. Enter coordinates below instead.');return}
    setBusy(true);setError('');
    navigator.geolocation.getCurrentPosition(
      pos=>search(pos.coords.latitude,pos.coords.longitude),
      e=>{setBusy(false);setError(e.code===1?'Location permission was not granted. Enter coordinates below, or enable permission in browser settings.':'Could not read your location. Enter coordinates below instead.')},
      {timeout:12000,maximumAge:300000}
    );
  }
  function submit(e){
    e.preventDefault();
    const y=Number(lat),x=Number(lon);
    if(!Number.isFinite(y)||!Number.isFinite(x)||y<-90||y>90||x<-180||x>180){setError('Enter valid latitude and longitude values.');return}
    search(y,x);
  }
  return <>
    <div className="page-title"><div><div className="eyebrow">CARE AROUND YOU</div><h1>Nearby healthcare</h1><p>Find mapped hospitals, clinics, doctors, pharmacies, and emergency facilities near you.</p></div></div>
    {error&&<div className="alert error">{error}</div>}
    <div className="nearby-intro"><div className="nearby-map-mark"><MapPin size={24}/></div><div><strong>Location is used only after you request it</strong><p>Coordinates are sent to OpenStreetMap Overpass. Confirm all facility details directly.</p></div></div>
    <form className="card coordinate-form" onSubmit={submit}>
      <label>Latitude<input type="number" min="-90" max="90" step="any" value={lat} onChange={e=>setLat(e.target.value)} placeholder="e.g. 12.9716" required/></label>
      <label>Longitude<input type="number" min="-180" max="180" step="any" value={lon} onChange={e=>setLon(e.target.value)} placeholder="e.g. 77.5946" required/></label>
      <label>Radius<select value={radius} onChange={e=>setRadius(e.target.value)}><option value="3000">3 km</option><option value="8000">8 km</option><option value="15000">15 km</option><option value="25000">25 km</option></select></label>
      <button className="btn secondary" disabled={busy}>{busy?'Searching…':'Search location'}</button>
      <button type="button" className="btn primary" onClick={useLocation} disabled={busy}><MapPin size={17}/>Use my location</button>
    </form>
    {center&&<div className="search-center"><MapPin size={15}/>Nearest-first search within {Number(radius)/1000} km of {center.lat.toFixed(5)}, {center.lon.toFixed(5)}<div className="segmented"><button className={view==='list'?'active':''} onClick={()=>setView('list')}>List</button><button className={view==='map'?'active':''} onClick={()=>setView('map')}>Map</button></div></div>}
    {notice&&<div className="info-strip"><CircleHelp size={17}/><span>{notice}</span></div>}
    {busy&&<div className="loading"><span className="spinner"/>Searching public map data…</div>}
    {!busy&&center&&view==='map'&&items.length>0&&<div className="card nearby-map"><MapContainer center={[center.lat,center.lon]} zoom={12} style={{height:'420px',width:'100%'}}><TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}{r}.png"/>{items.map(p=><CircleMarker key={p.id} center={[p.lat,p.lon]} radius={7} pathOptions={{color:'#087b6e',fillColor:'#25b69a',fillOpacity:0.9}}><Popup><strong>{p.name}</strong><br/>{p.address}</Popup></CircleMarker>)}</MapContainer></div>}
    {!busy&&items.length>0&&view==='list'&&<div className="nearby-grid">{items.map(p=><article className="card place-card" key={p.id}>
      <div className="place-icon"><Stethoscope size={18}/></div><div className="place-body"><span className="place-type">{p.type}{p.emergency?' · Emergency':''}</span><h3>{p.name}</h3><p><MapPin size={14}/>{p.address}</p>
      {p.phone&&<p><Phone size={14}/><a href={`tel:${p.phone}`}>{p.phone}</a></p>}<small>{(p.distanceMeters/1000).toFixed(1)} km away</small>
      {p.openingHours&&<small>{p.open24Hours?'24 hours':p.openingHours}</small>}<span className="source-tag">{p.attribution}</span>
      <a className="clinic-directions" href={p.directionsUrl} target="_blank" rel="noreferrer">Open directions <ArrowUpRight size={14}/></a></div>
    </article>)}</div>}
    {!busy&&center&&!items.length&&<section className="card section-card"><div className="empty"><div className="empty-icon"><MapPin size={22}/></div><h3>No mapped facilities found nearby</h3><p>Try a larger radius or another location.</p></div></section>}
    <div className="disclaimer-note"><ShieldCheck size={16}/> Listings and addresses come from OpenStreetMap and may be incomplete. Confirm details with the provider. This search does not dispatch emergency help.</div>
  </>;
}
