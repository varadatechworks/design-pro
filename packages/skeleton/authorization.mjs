/** Reused from varadatechworks/app-skeleton modules/authorization/simple.mjs, main @2cc6011. */
export const ACTIONS=Object.freeze(['view','create','edit','delete','approve','export','manage']);

export function allowedSimple(input={}) {
 if(!input||typeof input!=='object'||Array.isArray(input))return false;
 const {roles,roleGrants,resource,action}=input;
 if(!ACTIONS.includes(action)||typeof resource!=='string'||!resource)return false;
 if(!Array.isArray(roles)||!roleGrants||typeof roleGrants!=='object'||Array.isArray(roleGrants))return false;
 return roles.some(role=>{
  if(typeof role!=='string'||!Object.hasOwn(roleGrants,role))return false;
  const grants=roleGrants[role];
  return !!grants&&typeof grants==='object'&&!Array.isArray(grants)&&
   Object.hasOwn(grants,resource)&&Array.isArray(grants[resource])&&grants[resource].includes(action);
 });
}

export function requireSimple(input){if(!allowedSimple(input))throw new Error('Access denied');return true;}
