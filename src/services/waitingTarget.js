const KEY = 'busvision.waitingTarget.v1';
export function readWaitingTarget(now = Date.now()) {
  try {
    const t = JSON.parse(localStorage.getItem(KEY));
    return t && ['taipei', 'newtaipei'].includes(t.city) && t.routeId && t.routeName && t.stop?.id && ['0','1'].includes(t.stop.direction) && now >= t.createdAt && now - t.createdAt < 2 * 60 * 60 * 1000 ? {...t, destination:t.stop.destination || ''} : null;
  } catch { return null; }
}
export function saveWaitingTarget(route, stop) {
  const target = { city: route.city, routeId: route.id, routeName: route.name, pathId: route.pathId, destination: stop.destination || '', next:stop.next || '', stop: {...stop}, createdAt: Date.now() };
  localStorage.setItem(KEY, JSON.stringify(target));
  return target;
}
export function clearWaitingTarget() { localStorage.removeItem(KEY); }
export function matchesTarget(route, target) {
  const normalize = value => String(value || '').normalize('NFKC').replace(/\s/g, '').toUpperCase();
  return !!target && normalize(route) === normalize(target.routeName);
}
export function targetAnnouncement(route,destination,target) {
  const exactRoute=matchesTarget(route,target);
  const sameDirection=exactRoute && !!destination && destination===target.destination;
  return `${sameDirection?'你要搭的':exactRoute?'候車路線號碼符合':'辨識到'} ${route}，${destination?'往'+destination:'方向待確認'}`;
}
// Two positive frames acquire; sustained misses lose; cooldown prevents repeated cues.
export function createAlignmentTracker() {
  let hits = 0, aligned = false, lastSeen = 0, lastCue = -Infinity;
  return (detected, now) => {
    let cue = null;
    if (detected) {
      hits++; lastSeen = now;
      if (!aligned && hits >= 2) {
        aligned = true;
        if (now - lastCue >= 15000) { cue = 'acquired'; lastCue = now; }
      }
    } else {
      hits = 0;
      if (aligned && now - lastSeen >= 5000) {
        aligned = false; cue = 'lost';
      }
    }
    return {aligned, cue};
  };
}
