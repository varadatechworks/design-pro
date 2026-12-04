const WINDOW_MS=60_000;
const MAX_CLIENT_KEYS=50_000;

export function consumeRateLimit(store,key,limit,{now=Date.now(),windowMs=WINDOW_MS,maxKeys=MAX_CLIENT_KEYS}={}){
 if(!(store instanceof Map)||typeof key!=='string'||!key.trim()||!Number.isInteger(limit)||limit<1||!Number.isFinite(now)||!Number.isFinite(windowMs)||windowMs<1||!Number.isInteger(maxKeys)||maxKeys<1)throw new TypeError('A Map, non-empty client key, positive limit, valid clock/window and positive storage bound are required');
 const previous=store.get(key)||[];
 const recent=previous.filter(timestamp=>Number.isFinite(timestamp)&&now-timestamp<windowMs&&timestamp<=now);
 const allowed=recent.length<limit;
 if(allowed)recent.push(now);
 store.delete(key);
 store.set(key,recent);
 if(store.size>maxKeys){
  for(const [client,timestamps] of store){
   const active=timestamps.filter(timestamp=>Number.isFinite(timestamp)&&now-timestamp<windowMs&&timestamp<=now);
   if(active.length)store.set(client,active);
   else store.delete(client);
  }
  while(store.size>maxKeys)store.delete(store.keys().next().value);
 }
 return allowed;
}
