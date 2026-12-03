import {expect,test} from '@playwright/test';

test.use({timezoneId:'America/Los_Angeles'});

test('simulated pickup scheduling and collection follow the IST calendar',async({page,isMobile})=>{
 await page.clock.install({time:new Date('2026-12-31T17:30:00Z')});

 const items=['aaaaaaaa','bbbbbbbb','cccccccc'].map(prefix=>({
  id:'return-'+prefix,orderId:prefix,reason:'Fixture reason',status:'APPROVED',reviewNote:null,
  createdAt:'2026-12-30T00:00:00Z',reasonCategory:'OTHER',
  pickupStatus:'NONE',pickupDate:null as string|null,pickupCarrier:null as string|null,pickupReference:null as string|null,
  order:{id:prefix,totalPaise:100000,paymentMethod:'COD',user:{name:'Fixture customer',email:'customer@example.invalid'},refund:null}
 }));
 const submitted:{id:string;action:string;date?:string}[]=[];
 await page.route('**/api/**',async route=>{
  const req=route.request(),path=new URL(req.url()).pathname;
  if(path==='/api/users/me')return route.fulfill({json:{user:{id:'fixture-admin',role:'ADMIN'}}});
  if(path==='/api/admin/access')return route.fulfill({json:{authorized:true}});
  if(path==='/api/admin/commerce/returns'){
   return route.fulfill({json:{items,hasMore:false,pickupEnabled:true,reasonCounts:[],products:[],
    counts:{requested:0,approved:3,scheduled:0,pickedUp:0,received:0,rejected:0}}});
  }
  const item=items.find(item=>path==='/api/admin/commerce/returns/'+item.id+'/pickup');
  if(item&&req.method()==='POST'){
   const body=req.postDataJSON();
   submitted.push({id:item.id,action:body.action,date:body.date});
   if(body.action==='SCHEDULE'){
    item.pickupStatus='SCHEDULED';
    item.pickupDate=body.date;
    item.pickupCarrier=body.carrier;
    item.pickupReference=body.reference;
   }else{
    item.pickupStatus='PICKED_UP';
   }
   return route.fulfill({json:{message:'Fixture pickup updated.'}});
  }
  return route.fulfill({status:404,json:{error:'Unavailable in pickup fixture.'}});
 });

 await page.goto('/admin');
 if(isMobile)await page.getByRole('button',{name:'Sections',exact:true}).click();
 await page.getByRole('navigation',{name:'Admin sections'}).getByRole('button',{name:'Returns',exact:true}).click();
 const first=page.locator('article.admin-line').filter({hasText:'#AAAAAAAA'});
 const second=page.locator('article.admin-line').filter({hasText:'#BBBBBBBB'});
 const date=first.getByLabel('Pickup date (IST)');
 await expect(date).toHaveAttribute('min','2026-12-31');
 await first.getByLabel('Test courier').fill('Fixture courier');
 await first.getByLabel('Test pickup reference').fill('FIXTURE-TODAY');
 const schedule=first.getByRole('button',{name:'Schedule test pickup'});
 await date.fill('2026-12-30');
 await schedule.click();
 await expect(first.getByRole('alert')).toHaveText('Pickup date must not be in the past (IST).');
 expect(submitted).toHaveLength(0);
 await date.fill('2026-12-31');
 await schedule.click();

 const collectToday=first.getByRole('button',{name:'Mark test pickup collected'});
 await expect(collectToday).toBeEnabled();
 await second.getByLabel('Pickup date (IST)').fill('2027-01-01');
 await second.getByLabel('Test courier').fill('Fixture courier');
 await second.getByLabel('Test pickup reference').fill('FIXTURE-TOMORROW');
 await second.getByRole('button',{name:'Schedule test pickup'}).click();
 const collectTomorrow=second.getByRole('button',{name:'Mark test pickup collected'});
 await expect(collectTomorrow).toBeDisabled();
 await expect(second.getByText('Pickup can be recorded on or after 2027-01-01 (IST).')).toBeVisible();
 expect(submitted).toEqual([
  {id:items[0].id,action:'SCHEDULE',date:'2026-12-31'},
  {id:items[1].id,action:'SCHEDULE',date:'2027-01-01'}
 ]);

 const openDate=page.locator('article.admin-line').filter({hasText:'#CCCCCCCC'}).getByLabel('Pickup date (IST)');
 await page.clock.pauseAt(new Date('2026-12-31T18:29:59Z'));
 await expect(openDate).toHaveAttribute('min','2026-12-31');
 await expect(collectTomorrow).toBeDisabled();
 await page.clock.runFor(1000);
 await page.clock.resume();
 await expect(openDate).toHaveAttribute('min','2027-01-01');
 await expect(collectTomorrow).toBeEnabled();
 for(const button of [collectTomorrow,collectToday]){
  page.once('dialog',dialog=>dialog.accept());
  await button.click();
  await expect(button).toHaveCount(0);
 }
 expect(submitted.slice(2)).toEqual([
  {id:items[1].id,action:'COLLECT',date:undefined},
  {id:items[0].id,action:'COLLECT',date:undefined}
 ]);
});
