"""Optional visual smoke test. Run `python tests/visual-smoke.py` if Playwright and Chromium are installed.
Runs a deterministic mocked UI without real external API/payment credentials.
"""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json,re,os,shutil

ROOT=Path(__file__).resolve().parents[1]
HTML=re.sub(r'<script[^>]*src="/app.js"[^>]*></script>','',(ROOT/'apps/web/index.html').read_text())
HTML=re.sub(r'<link[^>]*rel="(?:stylesheet|icon)"[^>]*>','',HTML)
CSS=(ROOT/'apps/web/styles.css').read_text()+'\n'+(ROOT/'apps/web/ux.css').read_text()
SCRIPT=(ROOT/'apps/web/app.js').read_text()
CATALOG={'categories':[], 'materials':{},'finishes':{},'kitItems':{}}

BASE_MOCK={
 '/api/v1/health':{'status':'ok','paymentsEnabled':False,'uatDemoEnabled':True},
 '/api/v1/auth/csrf':{'csrf':'mockcsrf'},
 '/api/v1/admin/dashboard':{'counts':{'users':129,'quotes':48,'orders':35,'proofs':13,'refunds':2,'shipments':25},'orderStatuses':[{'status':'pending_proof','count':8},{'status':'in_production','count':14},{'status':'shipped','count':13}]},
 '/api/v1/refunds':{'refunds':[]},
 '/api/v1/admin/inventory':{'inventory':[]},
 '/api/v1/admin/work-orders':{'workOrders':[]},
 '/api/v1/admin/quality-inspections':{'inspections':[]},
 '/api/v1/tickets':{'tickets':[{'id':'tkt_UAT_0001','order_id':'ord_UAT_SAMPLE_00001','subject':'Artwork correction required','category':'artwork','status':'open','updated_at':'2026-11-09T12:00:00.000Z'}]},
 '/api/v1/tickets/tkt_UAT_0001':{'ticket':{'id':'tkt_UAT_0001','order_id':'ord_UAT_SAMPLE_00001','subject':'Artwork correction required','category':'artwork','status':'open'},'messages':[{'author_id':'u1','message':'Please update the logo before release','created_at':'2026-11-09T12:00:00.000Z'}]},
 '/api/v1/admin/audit':{'events':[]},
 '/api/v1/admin/users':{'users':[]},
 '/api/v1/admin/roles':{'defaultRoles':{},'customRoles':[]},
 '/api/v1/quotes':{'quotes':[{'id':'qte_UAT_SAMPLE_00001','status':'firm','estimate':{'categoryName':'Corporate Welcome Kits','totalMinor':160000},'configuration':{'quantity':20},'firm_total_minor':160000}]},
 '/api/v1/orders':{'orders':[{'id':'ord_UAT_SAMPLE_00001','quote_id':'qte_UAT_SAMPLE_00001','total_minor':160000,'status':'pending_payment','address':'42 Main Road, Bengaluru, Karnataka 560040'},{'id':'ord_UAT_SAMPLE_00002','quote_id':'qte_UAT_SAMPLE_00002','total_minor':150000,'status':'ready_to_ship','address':'42 Main Road, Bengaluru'}]},
 '/api/v1/orders/ord_UAT_SAMPLE_00001':{'order':{'id':'ord_UAT_SAMPLE_00001','quote_id':'qte_UAT_SAMPLE_00001','total_minor':160000,'status':'pending_payment','address':'42 Main Road, Bengaluru, Karnataka 560040'},'proofs':[],'payments':[],'shipments':[],'destinations':[{'id':'dst_first','recipient':'Customer','address':'42 Main Road, Bengaluru, Karnataka 560040','quantity':20}],'qualityChecks':[]},
 '/api/v1/orders/ord_UAT_SAMPLE_00002':{'order':{'id':'ord_UAT_SAMPLE_00002','quote_id':'qte_UAT_SAMPLE_00002','total_minor':150000,'status':'ready_to_ship','address':'42 Main Road, Bengaluru'},'proofs':[],'payments':[],'shipments':[],'destinations':[{'id':'dst_second','recipient':'Customer','address':'42 Main Road, Bengaluru, Karnataka 560040','quantity':20}],'qualityChecks':[]}
}

MOCK_SCRIPT=r'''window.__requests=[];
window.fetch=async(u,opts={})=>{const requestUrl=String(u),path=requestUrl.split('?')[0],method=opts.method||'GET';window.__requests.push({path:requestUrl,method,body:opts.body||null});
 if(path.endsWith('/estimate'))return {ok:true,status:200,json:async()=>({quantity:20,totalMinor:160000,unitInclTaxMinor:8000,netMinor:130000,costMinor:110000,taxMinor:30000,status:'indicative',breakdown:[{label:'Production',costMinor:110000}],warnings:['Illustrative pricing, not a firm quote.'],leadDays:7})};
 if(path==='/api/v1/auth/login'&&method==='POST')return {ok:true,status:200,json:async()=>({user:{id:'u1',role:'CUSTOMER',displayName:'Aarav Patel',email:'qa@example.test'},csrf:'mockcsrf'})};
 if(method!=='GET')return {ok:true,status:200,json:async()=>({message:'UAT request accepted',id:'mock_action'})};
 const data=window.__mock[path];const success=!!data&&!data.error;
 return {ok:success,status:success?200:401,json:async()=>data||{error:'Not signed in'}};
};'''

def page_setup(browser,viewport,role):
 page=browser.new_page(viewport=viewport,device_scale_factor=1)
 errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
 page.set_content(HTML)
 page.add_style_tag(content=CSS)
 mock={**BASE_MOCK,'/api/v1/catalog':CATALOG,'/api/v1/site-content':{'content':{'heroTitle':'Beyond ordinary. | Made for wonder.'},'pages':[]},'/api/v1/auth/me':{'user':{'id':'u1','role':role,'displayName':'Aarav Patel','email':'qa@example.test'}}}
 page.evaluate('(x)=>window.__mock=x',mock)
 page.add_script_tag(content=MOCK_SCRIPT)
 page.add_script_tag(content=SCRIPT)
 page.wait_for_function("() => document.querySelector('.hero h1 em')?.textContent === 'Made for wonder.'", timeout=5000)
 assert not errors,errors
 assert page.locator('#designStudioControls').count()==1
 assert page.locator('.hero h1 em').inner_text()=='Made for wonder.'
 assert page.locator('.hero h1').inner_text()=='Beyond ordinary. Made for wonder.'
 assert page.locator('.delivery-options').evaluate("(el)=>el.closest('.estimate-panel')!==null")
 assert page.locator('#stateSelect').evaluate("(el)=>el.closest('.studio-controls')===null")
 assert page.locator('#shapePreset').evaluate("(el)=>el.closest('.studio-controls')!==null")
 assert page.locator('#faceSelector').evaluate("(el)=>el.closest('.studio-controls')!==null")
 assert page.locator('#faceSelector [role=tab]').count()==6
 assert page.locator('#view360Toggle').count()==1
 assert page.locator('#rotationSlider').count()==1
 assert page.locator('#rotationValue').text_content()=='331°'
 page.locator('#stateSelect').select_option('KA')
 page.locator('#destinationCountInput').fill('2')
 page.locator('#shipInput').uncheck()
 delivery_payload=page.evaluate("()=>JSON.parse([...window.__requests].filter(x=>x.path.endsWith('/estimate')).at(-1).body)")
 assert delivery_payload['destinationState']=='KA'
 assert delivery_payload['destinationCount']==2
 assert delivery_payload['shipping'] is False
 page.locator('#faceTab-front').focus()
 page.keyboard.press('End')
 assert page.locator('#faceTab-bottom').get_attribute('aria-selected')=='true'
 page.keyboard.press('Home')
 assert page.locator('#faceTab-front').get_attribute('aria-selected')=='true'
 page.locator('#productSelect').select_option('corporate-gift')
 assert page.locator('.product-cube').get_attribute('data-shape')=='bottle'
 page.locator('#productSelect').select_option('labels')
 assert page.locator('.product-cube').get_attribute('data-shape')=='label-sheet'
 page.locator('#productSelect').select_option('display')
 assert page.locator('.product-cube').get_attribute('data-shape')=='display'
 page.locator('#productSelect').select_option('welcome-kit')
 assert page.locator('.product-cube').get_attribute('data-shape')=='rectangular'
 page.locator('#faceTab-back').click()
 page.locator('#faceColorInput').fill('#234567')
 assert page.locator('.product-cube').evaluate("(el)=>el.style.getPropertyValue('--face-back')")=='#234567'
 page.locator('#faceTextInput').fill('Made for you')
 page.locator('#faceFontFamily').select_option('sans')
 page.locator('#faceFontStyle').select_option('italic')
 page.locator('#faceFontWeight').select_option('800')
 page.locator('#faceFontColor').fill('#ffffff')
 page.locator('#faceFontSize').fill('24')
 page.locator('#faceTextAlign').select_option('right')
 assert page.locator('.face.back .face-custom-text').inner_text()=='Made for you'
 assert page.locator('.face.back .face-custom-text').evaluate("(el)=>el.style.fontStyle")=='italic'
 assert page.locator('.face.back .face-custom-text').evaluate("(el)=>el.style.fontWeight")=='800'
 assert page.locator('.face.back .face-custom-text').evaluate("(el)=>el.style.color")=='rgb(255, 255, 255)'
 assert page.locator('#faceFontSize').input_value()=='24'
 page.locator('#productCube').evaluate("el=>el.style.transform='rotateX(0deg) rotateY(180deg)'")
 text_frame=page.locator('.face.back .face-text-frame')
 assert text_frame.count()==1,'Side text should be rendered as a selectable canvas object'
 text_frame.scroll_into_view_if_needed()
 text_before=text_frame.evaluate("(el)=>el.style.left")
 # Drive the same Pointer Events consumed by the editor. A real mouse hit-test on a
 # transformed 3D back face is browser/compositor-dependent in headless Chromium;
 # dispatching on the selected frame keeps this smoke test focused on drag logic.
 page.evaluate("""() => {
  const frame=document.querySelector('.face.back .face-text-frame');
  const cube=document.querySelector('#productCube');
  const rect=frame.getBoundingClientRect();
  const x=rect.left+rect.width/2, y=rect.top+rect.height/2;
  const fire=(target,type,clientX,clientY)=>target.dispatchEvent(new PointerEvent(type,{
   bubbles:true,cancelable:true,pointerId:71,pointerType:'mouse',clientX,clientY
  }));
  fire(frame,'pointerdown',x,y);
  fire(cube,'pointermove',x+16,y+10);
  fire(cube,'pointerup',x+16,y+10);
 }""")
 text_after=text_frame.evaluate("(el)=>el.style.left")
 assert text_before!=text_after,'Text object should be draggable on the selected product side'
 text_handle=text_frame.locator('.face-text-resize')
 text_handle_bounds=text_handle.bounding_box()
 text_width_before=text_frame.evaluate("(el)=>el.style.width")
 page.evaluate("""() => {
  const frame=document.querySelector('.face.back .face-text-frame');
  const handle=frame.querySelector('.face-text-resize');
  const rect=handle.getBoundingClientRect();
  const x=rect.left+rect.width/2, y=rect.top+rect.height/2;
  const fire=(target,type,clientX,clientY)=>target.dispatchEvent(new PointerEvent(type,{
   bubbles:true,cancelable:true,pointerId:72,pointerType:'mouse',clientX,clientY
  }));
  fire(handle,'pointerdown',x,y);
  fire(frame,'pointermove',x+12,y+8);
  fire(frame,'pointerup',x+12,y+8);
 }""")
 text_width_after=text_frame.evaluate("(el)=>el.style.width")
 assert text_width_before!=text_width_after,'Text resize handle should change the text box size'
 text_font_after=text_frame.locator('.face-custom-text').evaluate("(el)=>el.style.fontSize")
 assert text_font_after!='24px','Text resize handle should scale the font size as well'
 # Multiple independent text objects can coexist on the same side.
 page.locator('#addTextLayer').click()
 assert page.locator('.face.back .face-text-frame').count()==2
 assert page.locator('#textLayerList .text-layer-item').count()==2
 page.locator('#faceTextInput').fill('Second independent line')
 assert page.locator('.face.back .face-text-frame .face-custom-text').count()==2
 page.locator('#deleteTextLayer').click()
 assert page.locator('.face.back .face-text-frame').count()==1
 # Grid is a preview-only overlay and can be toggled without affecting the model.
 assert page.locator('#studioPreviewControls').count()==1
 assert page.locator('#studioPreviewControls').evaluate("el=>el.closest('.studio-center')!==null"),'Preview controls must live in the middle pane'
 page.locator('#studioPreviewControls > summary').click()
 page.locator('#previewGridToggle').uncheck()
 assert not page.locator('#productCube').evaluate("(el)=>el.classList.contains('grid-visible')")
 page.locator('#previewGridToggle').check()
 assert page.locator('#productCube').evaluate("(el)=>el.classList.contains('grid-visible')")
 # Additional packaging shape presets are selectable.
 page.locator('#shapePreset').select_option('hexagon-box')
 assert page.locator('#productCube').get_attribute('data-shape')=='hexagon-box'
 page.locator('#shapePreset').select_option('pentagon-box')
 assert page.locator('#productCube').get_attribute('data-shape')=='pentagon-box'
 page.locator('#shapePreset').select_option('cube')
 page.locator('#faceTab-front').click()
 assert page.locator('.face.front .face-text-frame').count()==0,'Text must remain isolated to its own side'
 page.locator('#faceTab-back').click()
 assert page.locator('.face.back .face-text-frame').count()==1,'Text position should persist when switching sides'
 page.locator('#faceTab-front').click()
 page.locator('#faceTab-back').click()
 assert page.locator('#faceFontFamily').input_value()=='sans'
 assert int(page.locator('#faceFontSize').input_value())==int(float(text_font_after.replace('px','')))
 page.locator('#shapePreset').select_option('cube')
 assert page.locator('.product-cube').get_attribute('data-shape')=='cube'
 page.locator('#rotationSlider').fill('120')
 assert page.locator('#rotationValue').inner_text()=='120°'
 page.locator('#view360Toggle').click()
 assert page.locator('#cubeScene').evaluate("(el)=>el.classList.contains('is-spinning')")
 assert page.locator('#view360Toggle').get_attribute('aria-pressed')=='true'
 page.locator('#view360Toggle').click()
 assert not page.locator('#cubeScene').evaluate("(el)=>el.classList.contains('is-spinning')")
 svg={"name":"outline.svg","mimeType":"image/svg+xml","buffer":b'<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="150mm" viewBox="0 0 200 150"><rect x="4" y="4" width="192" height="142" fill="none" stroke="#222"/><text x="10" y="20">Brand line</text></svg>'}
 page.locator('#customShapeUpload').set_input_files(svg)
 page.wait_for_timeout(50)
 assert not page.locator('#customShapeThumb').is_hidden()
 page.locator('.left-studio-details > summary').nth(1).click()
 page.locator('#artworkUpload').set_input_files(svg)
 page.wait_for_timeout(60)
 assert '200 × 150 mm' in page.locator('#artworkImportStatus').inner_text()
 assert page.locator('.face.back .face-artwork-frame').count()==1
 page.locator('#faceTab-front').click()
 page.locator('#faceImageUpload').set_input_files(svg)
 page.wait_for_timeout(60)
 frame=page.locator('.face.front .face-artwork-frame')
 assert frame.count()==1
 assert frame.locator('img').get_attribute('draggable')=='false'
 assert frame.locator('img').evaluate("(el)=>getComputedStyle(el).pointerEvents")=='auto'
 # Return the model to a front-facing view so the overlay is not occluded by another 3D face.
 page.locator('#viewFront').click()
 frame.scroll_into_view_if_needed()
 page.wait_for_timeout(300)
 before=frame.evaluate("(el)=>el.style.left")
 # Use the same pointer events consumed by the editor. Hit-testing a rotated 3D
 # face can vary across headless compositors, so target the artwork object directly.
 page.evaluate("""() => {
  const frame=document.querySelector('.face.front .face-artwork-frame');
  const cube=document.querySelector('#productCube');
  const rect=frame.getBoundingClientRect(),x=rect.left+rect.width/2,y=rect.top+rect.height/2;
  const fire=(target,type,clientX,clientY)=>target.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:73,pointerType:'mouse',clientX,clientY}));
  fire(frame,'pointerdown',x,y);fire(cube,'pointermove',x+18,y+12);fire(cube,'pointerup',x+18,y+12);
 }""")
 after=frame.evaluate("(el)=>el.style.left")
 assert before!=after,'Artwork should be draggable on the selected product side'
 handle=frame.locator('.face-artwork-resize')
 width_before=frame.evaluate("(el)=>el.style.width")
 page.evaluate("""() => {
  const frame=document.querySelector('.face.front .face-artwork-frame'),handle=frame.querySelector('.face-artwork-resize'),cube=document.querySelector('#productCube');
  const rect=handle.getBoundingClientRect(),x=rect.left+rect.width/2,y=rect.top+rect.height/2;
  const fire=(target,type,clientX,clientY)=>target.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:74,pointerType:'mouse',clientX,clientY}));
  fire(handle,'pointerdown',x,y);fire(cube,'pointermove',x+14,y+10);fire(cube,'pointerup',x+14,y+10);
 }""")
 width_after=frame.evaluate("(el)=>el.style.width")
 assert width_before!=width_after,'Artwork resize handle should change the image size'
 assert not page.evaluate('document.documentElement.scrollWidth > innerWidth'),'Unexpected horizontal overflow after design studio interaction'
 return page,errors

def guest_page_setup(browser,viewport):
 page=browser.new_page(viewport=viewport,device_scale_factor=1)
 errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
 page.set_content(HTML)
 page.add_style_tag(content=CSS)
 mock={**BASE_MOCK,'/api/v1/catalog':CATALOG,'/api/v1/site-content':{'content':{'heroTitle':'Beyond ordinary. | Made for wonder.'},'pages':[]},'/api/v1/auth/me':{'error':'Not signed in'}}
 page.evaluate('(x)=>window.__mock=x',mock)
 page.add_script_tag(content=MOCK_SCRIPT)
 page.add_script_tag(content=SCRIPT)
 page.wait_for_function("() => document.querySelector('#guestStudioLock') !== null",timeout=5000)
 page.wait_for_function("() => document.querySelector('#grandTotal')?.textContent !== 'Calculating…' && document.querySelector('#grandTotal')?.textContent !== '—'",timeout=5000)
 return page,errors


def run():
 global CATALOG
 # Stable catalog snapshot from the app catalog module.
 import subprocess
 script="import {CATEGORIES,MATERIALS,FINISHES,KIT_ITEMS} from './packages/core/catalog.mjs';console.log(JSON.stringify({categories:CATEGORIES,materials:MATERIALS,finishes:FINISHES,kitItems:KIT_ITEMS}))"
 CATALOG=json.loads(subprocess.check_output(['node','--input-type=module','-e',script],cwd=ROOT,text=True))
 with sync_playwright() as p:
  browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium') or shutil.which('chromium-browser') or p.chromium.executable_path,headless=True,args=['--no-sandbox'])
  for width in (375,768,1440):
   pg,errors=page_setup(browser,{'width':width,'height':900},'SUPER_ADMIN')
   if width==375:
    # Verify the mobile navigation opens and closes through actual pointer interaction.
    menu=pg.locator('#menuToggle')
    assert menu.is_visible(),'Mobile navigation toggle must be visible at 375px'
    menu.click()
    assert menu.get_attribute('aria-expanded')=='true'
    assert pg.locator('.nav.menu-open').count()==1
    pg.locator('.nav a').first.click()
    assert menu.get_attribute('aria-expanded')=='false'
    assert pg.locator('.nav.menu-open').count()==0
   assert pg.locator('.portal-sidebar').count()==1
   assert pg.locator('.mini-stat').count()>=4
   pg.evaluate("""() => {
    window.__tabClickProbe={capture:0,bubble:0};
    document.addEventListener('click',()=>window.__tabClickProbe.capture++,true);
    document.addEventListener('click',()=>window.__tabClickProbe.bubble++);
   }""")
   pg.locator('[data-tab="shipping"]').click()
   # Rendering the workspace tab is async: wait for the orders API response to
   # populate the eligible-order selector instead of racing the DOM update.
   try:
    pg.wait_for_function("() => { const select=document.querySelector('#shipmentForm select[name=orderId]'); return !!select && [...select.options].some(option=>option.value==='ord_UAT_SAMPLE_00002'); }", timeout=3000)
   except Exception as exc:
    diagnostics=pg.evaluate("""() => ({
     tabButtons:[...document.querySelectorAll('[data-tab]')].map(b=>({tab:b.dataset.tab,active:b.classList.contains('active')})),
     workspaceText:document.querySelector('#workspaceData')?.innerText||null,
     shipmentForm:!!document.querySelector('#shipmentForm'),
     shipmentOptions:[...(document.querySelector('#shipmentForm select[name=orderId]')?.options||[])].map(o=>({value:o.value,text:o.textContent})),
     requests:window.__requests||[],
     pageErrors:window.__pageErrors||[],
     clickProbe:window.__tabClickProbe||null,
     shippingButton:(()=>{const b=document.querySelector('.workspace-tabs [data-tab="shipping"]');if(!b)return null;const r=b.getBoundingClientRect();return {text:b.innerText,disabled:b.disabled,rect:{x:r.x,y:r.y,width:r.width,height:r.height},hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.outerHTML?.slice(0,240)}})()
    })""")
    raise AssertionError('Shipping tab failed to populate the eligible order selector. Browser diagnostics: '+json.dumps(diagnostics,ensure_ascii=False)) from exc
   assert pg.locator('#shipmentForm select[name=orderId] option').count()==1
   assert pg.locator('#shipmentDestinationSelect option').count()==1
   pg.locator('[data-tab="orders"]').click()
   # Switching tabs must immediately remove the previous tab's interactive DOM.
   # Wait for the Orders page to finish rendering before selecting its order row.
   try:
    pg.wait_for_function("""() => {
     const title=document.querySelector('#portalPageTitle');
     const detailButton=document.querySelector('#workspaceData [data-detail="ord_UAT_SAMPLE_00001"]');
     return title?.textContent==='Order operations' && !!detailButton &&
       !document.querySelector('#workspaceData #shipmentForm');
    }""",timeout=5000)
   except Exception as exc:
    diagnostics=pg.evaluate("""() => ({
     pageTitle:document.querySelector('#portalPageTitle')?.textContent||null,
     workspaceText:document.querySelector('#workspaceData')?.innerText||null,
     orderButton:document.querySelector('#workspaceData [data-detail="ord_UAT_SAMPLE_00001"]')?.outerHTML||null,
     shipmentForm:!!document.querySelector('#workspaceData #shipmentForm'),
     requests:window.__requests||[],
     pageErrors:window.__pageErrors||[]
    })""")
    raise AssertionError('Orders tab did not finish rendering before order selection. Browser diagnostics: '+json.dumps(diagnostics,ensure_ascii=False)) from exc
   pg.locator('#workspaceData [data-detail="ord_UAT_SAMPLE_00001"]').click()
   try:
    pg.wait_for_function("""() => {
     const panel=document.querySelector('#orderDetails .detail-panel');
     return !!panel && panel.textContent.includes('Production & delivery journey');
    }""",timeout=5000)
   except Exception as exc:
    diagnostics=pg.evaluate("""() => ({
     detailHost:document.querySelector('#orderDetails')?.innerHTML||null,
     requests:window.__requests||[],
     toast:document.querySelector('#toast')?.innerText||null,
     pageErrors:window.__pageErrors||[],
     detailButton:document.querySelector('[data-detail="ord_UAT_SAMPLE_00001"]')?.outerHTML||null
    })""")
    raise AssertionError('Order detail did not render after the detail action. Browser diagnostics: '+json.dumps(diagnostics,ensure_ascii=False)) from exc
   assert pg.locator('#orderDetails .detail-panel').count()==1
   assert pg.evaluate("""() => (window.__requests||[]).some(request => request.method==='GET' && request.path.split('?')[0]==='/api/v1/orders/ord_UAT_SAMPLE_00001')"""), 'View details must call the order detail API for the selected order'
   capture_button=pg.locator('[data-demo-capture="ord_UAT_SAMPLE_00001"]')
   assert capture_button.count()==1
   assert capture_button.get_attribute('data-demo-capture-bound')=='true'
   capture_button.click()
   try:
    pg.wait_for_function("() => document.querySelector('#actionDialog')?.open === true",timeout=1500)
   except Exception as exc:
    diagnostics=pg.evaluate("""() => ({
     dialogOpen:document.querySelector('#actionDialog')?.open||false,
     dialogTitle:document.querySelector('#actionDialogTitle')?.textContent||null,
     captureButton:document.querySelector('[data-demo-capture]')?.outerHTML||null,
     requests:window.__requests||[],
     pageErrors:window.__pageErrors||[],
     toast:document.querySelector('#toast')?.innerText||null
    })""")
    raise AssertionError('UAT capture action did not open its confirmation dialog. Browser diagnostics: '+json.dumps(diagnostics,ensure_ascii=False)) from exc
   pg.locator('#actionDialogCancel').click()
   assert not pg.locator('#actionDialog').evaluate('(el)=>el.open')
   pg.locator('[data-tab="tickets"]').click()
   ticket_button=pg.locator('[data-ticket-detail="tkt_UAT_0001"]')
   assert ticket_button.count()==1
   assert ticket_button.get_attribute('data-ticket-detail-bound')=='true', 'Ticket detail action must be explicitly bound after rendering'
   ticket_button.click()
   try:
    pg.wait_for_function("() => document.querySelector('#ticketDetails .detail-panel') !== null",timeout=3000)
   except Exception as exc:
    diagnostics=pg.evaluate("""() => ({
     ticketPanel:document.querySelector('#ticketDetails')?.innerHTML||null,
     ticketButton:document.querySelector('[data-ticket-detail="tkt_UAT_0001"]')?.outerHTML||null,
     requests:window.__requests||[],
     pageErrors:window.__pageErrors||[],
     toast:document.querySelector('#toast')?.innerText||null
    })""")
    raise AssertionError('Ticket detail action did not render its panel. Browser diagnostics: '+json.dumps(diagnostics,ensure_ascii=False)) from exc
   assert pg.locator('#ticketDetails .detail-panel').count()==1
   assert pg.evaluate("() => (window.__requests||[]).some(request => request.method==='GET' && request.path.split('?')[0]==='/api/v1/tickets/tkt_UAT_0001')"), 'Opening a service request must fetch its detail from the ticket API'
   pg.evaluate("showAuth('login')")
   assert pg.locator('#authModal').is_visible()
   pg.keyboard.press('Escape')
   assert not pg.locator('#authModal').is_visible()
   pg.evaluate("notify('Status feedback test')")
   assert pg.locator('#toast').is_visible()
   pg.locator('.toast-dismiss').click()
   assert not pg.locator('#toast').is_visible()
   assert not errors,errors
   pg.close()
  customer,errors=page_setup(browser,{'width':390,'height':844},'CUSTOMER')
  accept_button=customer.locator('[data-accept="qte_UAT_SAMPLE_00001"]')
  assert accept_button.count()==1
  assert accept_button.get_attribute('data-accept-bound')=='true', 'Quote acceptance action must be explicitly bound after rendering'
  accept_button.click()
  try:
   customer.wait_for_function("() => document.querySelector('#actionDialog')?.open === true",timeout=1500)
  except Exception as exc:
   diagnostics=customer.evaluate("""() => ({dialogOpen:document.querySelector('#actionDialog')?.open||false,button:document.querySelector('[data-accept="qte_UAT_SAMPLE_00001"]')?.outerHTML||null,requests:window.__requests||[],pageErrors:window.__pageErrors||[],toast:document.querySelector('#toast')?.innerText||null})""")
   raise AssertionError('Quote acceptance action did not open its confirmation dialog. Browser diagnostics: '+json.dumps(diagnostics,ensure_ascii=False)) from exc
  customer.locator('#actionDialogConfirm').click()
  customer.wait_for_timeout(40)
  assert any(x['path'].endswith('/accept') for x in customer.evaluate('window.__requests'))
  assert not errors,errors
  customer.close()
  guest,guest_errors=guest_page_setup(browser,{'width':390,'height':844})
  # Guests retain product configuration and live estimates, but every design editor control is disabled.
  assert guest.locator('#guestStudioLock').is_visible()
  assert guest.locator('#leftStudioTools').get_attribute('aria-disabled')=='true'
  for selector in ['#faceTextInput','#faceColorInput','#shapePreset','#customShapeUpload','#customFontUpload','#artworkUpload','#faceImageUpload']:
   assert guest.locator(selector).is_disabled(),f'Guest must not be able to focus or operate {selector}'
  for selector in ['#productSelect','#materialSelect','#finishSelect','#quantityInput','#stateSelect','#destinationCountInput','#rotationSlider','#viewFront']:
   assert not guest.locator(selector).is_disabled(),f'Guest product preview control unexpectedly disabled: {selector}'
  guest.locator('#quantityInput').fill('25')
  guest.wait_for_function("() => (window.__requests||[]).some(request => request.path.split('?')[0]==='/api/v1/estimate' && JSON.parse(request.body||'{}').quantity===25)",timeout=3000)
  assert not guest.evaluate("() => (window.__requests||[]).some(request => request.method==='POST' && request.path.split('?')[0]==='/api/v1/quotes')"),'Guest configuration must not create a quotation'
  guest.locator('#saveQuoteButton').click()
  assert guest.locator('#authModal').is_visible(),'Saving a guest estimate must request sign-in'
  assert not guest.evaluate("() => (window.__requests||[]).some(request => request.method==='POST' && request.path.split('?')[0]==='/api/v1/quotes')")
  # Exercise the real estimate failure path and subsequent recovery on a mobile viewport.
  guest.evaluate("""() => {
   window.__originalMockFetch=window.fetch;
   window.fetch=async (url,options={}) => {
    if(String(url).split('?')[0]==='/api/v1/estimate') return {ok:false,status:503,json:async()=>({error:'Estimate service temporarily unavailable'})};
    return window.__originalMockFetch(url,options);
   };
  }""")
  guest.locator('#quantityInput').fill('26')
  guest.wait_for_function("() => document.querySelector('#unitPrice')?.textContent.includes('temporarily unavailable') && document.querySelector('#grandTotal')?.textContent==='—'",timeout=3000)
  assert guest.locator('#grandTotal').get_attribute('role')=='status'
  assert guest.locator('#saveQuoteButton').is_disabled(),'A failed estimate must never be submittable'
  guest.evaluate("() => { window.fetch=window.__originalMockFetch; }")
  guest.locator('#quantityInput').fill('27')
  guest.wait_for_function("() => document.querySelector('#grandTotal')?.textContent.includes('₹') && !document.querySelector('#saveQuoteButton')?.disabled",timeout=3000)
  guest.locator('#authEmail').fill('qa@example.test')
  guest.locator('#authPassword').fill('TestPassword123!')
  guest.locator('#authSubmit').click()
  guest.wait_for_function("() => !document.querySelector('#guestStudioLock')",timeout=3000)
  assert guest.locator('#leftStudioTools').get_attribute('aria-disabled')=='false'
  for selector in ['#faceTextInput','#faceColorInput','#shapePreset','#customShapeUpload','#customFontUpload','#artworkUpload','#faceImageUpload']:
   assert not guest.locator(selector).is_disabled(),f'Signed-in design control remained disabled: {selector}'
  assert guest.locator('#accountButton').inner_text().startswith('Aarav')
  guest.locator('#accountButton').click()
  guest.wait_for_function("() => document.querySelector('#guestStudioLock') !== null",timeout=3000)
  assert guest.locator('#leftStudioTools').get_attribute('aria-disabled')=='true'
  assert guest.locator('#shapePreset').is_disabled(),'Signing out must re-lock design tools'
  assert not guest_errors,guest_errors
  guest.close()
  browser.close()
 print('VISUAL SMOKE PASS: 375px, 390px, 768px and 1440px; admin navigation, eligible shipment, order detail, UAT dialog, quote acceptance and guest/authenticated design-tool access.')

if __name__=='__main__':run()
