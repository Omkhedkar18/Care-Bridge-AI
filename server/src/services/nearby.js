function haversineMeters(lat1, lon1, lat2, lon2) {
  const toRad = value => value * Math.PI / 180;
  const earthRadius = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * earthRadius * Math.asin(Math.sqrt(a));
}

function classify(tags) {
  if (tags.amenity === 'pharmacy' || tags.healthcare === 'pharmacy') return { type: 'Pharmacy', emergency: false };
  if (tags.amenity === 'hospital' || tags.healthcare === 'hospital') return { type: 'Hospital', emergency: tags.emergency === 'yes' };
  if (tags.amenity === 'doctors' || tags.healthcare === 'doctor') return { type: 'Doctor', emergency: false };
  if (tags.amenity === 'clinic' || tags.healthcare === 'clinic') return { type: 'Clinic', emergency: tags.emergency === 'yes' };
  if (tags.amenity === 'ambulance') return { type: 'Ambulance service', emergency: true };
  return { type: 'Healthcare facility', emergency: false };
}

export async function findNearby(lat, lon, radiusMeters = 8000) {
  const endpoint = process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter';
  const query = `[out:json][timeout:18];(node["amenity"~"hospital|clinic|doctors|pharmacy|ambulance"](around:${radiusMeters},${lat},${lon});node["healthcare"~"hospital|clinic|doctor|pharmacy"](around:${radiusMeters},${lat},${lon});way["amenity"~"hospital|clinic|doctors|pharmacy|ambulance"](around:${radiusMeters},${lat},${lon});way["healthcare"~"hospital|clinic|doctor|pharmacy"](around:${radiusMeters},${lat},${lon}););out center tags;`;
  const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'CareBridgeAI/1.0' }, body: `data=${encodeURIComponent(query)}`, signal: AbortSignal.timeout(18000) });
  if (!response.ok) throw new Error('Nearby places service is temporarily unavailable.');
  const body = await response.json();
  const seen = new Set();
  return (body.elements || []).map(p => {
    const placeLat = p.lat ?? p.center?.lat;
    const placeLon = p.lon ?? p.center?.lon;
    if (!Number.isFinite(placeLat) || !Number.isFinite(placeLon)) return null;
    const tags = p.tags || {};
    const classification = classify(tags);
    const address = [tags['addr:housenumber'], tags['addr:street'], tags['addr:city'], tags['addr:postcode']]
      .filter(Boolean).join(', ');
    const phone = tags.phone || tags['contact:phone'] || null;
    const openingHours = tags.opening_hours || null;
    const distanceMeters = haversineMeters(lat, lon, placeLat, placeLon);
    return {
      id: `${p.type}/${p.id}`,
      name: tags.name || `Unnamed ${classification.type.toLowerCase()}`,
      type: classification.type,
      emergency: classification.emergency,
      lat: placeLat,
      lon: placeLon,
      distanceMeters: Math.round(distanceMeters),
      address: address || 'Address not listed',
      phone,
      openingHours,
      open24Hours: openingHours ? /^24\/7/i.test(openingHours) : false,
      source: 'OpenStreetMap',
      attribution: '© OpenStreetMap contributors',
      directionsUrl: `https://www.google.com/maps/dir/?api=1&destination=${placeLat},${placeLon}`
    };
  }).filter(Boolean).filter(p => {
    if (p.distanceMeters > radiusMeters) return false;
    const key = `${p.name.toLowerCase()}|${p.lat.toFixed(5)}|${p.lon.toFixed(5)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => a.distanceMeters - b.distanceMeters).slice(0, 60);
}
