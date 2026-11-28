import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';
import { db } from '../../config/database.js';
import { wrap,HttpError } from '../../middleware/http.js';
import { requireUser,requireAdmin } from '../auth/session.js';
import {lockStock,moveStock,recordStock} from '../inventory/ledger.js';

const slug=z.string().min(1).max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const name=z.string().trim().min(1).max(100);
const uuid=z.string().uuid();
const variant=z.object({sku:z.string().trim().min(1).max(80),size:name,color:name,stock:z.number().int().min(0).max(1000000)}).strict();
const product=z.object({slug,name,description:z.string().trim().min(1).max(4000),pricePaise:z.number().int().min(1).max(100000000),categoryId:uuid,brandId:uuid,images:z.array(z.object({url:z.string().url().max(2048).refine(v=>new URL(v).protocol==='https:','HTTPS images required'),alt:z.string().trim().min(1).max(250)}).strict()).max(12),variants:z.array(variant).min(1).max(100)}).strict();
const listQuery=z.object({q:z.string().trim().max(100).optional(),category:slug.optional(),brand:slug.optional(),size:name.optional(),color:name.optional(),minPrice:z.coerce.number().int().min(0).max(100000000).optional(),maxPrice:z.coerce.number().int().min(0).max(100000000).optional(),inStock:z.enum(['true','false']).optional(),featured:z.enum(['true','false']).optional(),sort:z.enum(['new','price-asc','price-desc']).default('new'),page:z.coerce.number().int().min(1).max(1000).default(1),limit:z.coerce.number().int().min(1).max(48).default(12)}).strict().refine(v=>v.minPrice===undefined||v.maxPrice===undefined||v.minPrice<=v.maxPrice,{message:'Minimum price exceeds maximum.'});
const include={category:{select:{name:true,slug:true}},brand:{select:{name:true,slug:true}},images:{orderBy:{position:'asc'}},variants:{orderBy:[{size:'asc'},{color:'asc'}]}} satisfies Prisma.ProductInclude;
type Row=Prisma.ProductGetPayload<{include:typeof include}>;
const publicProduct=(p:Row)=>({id:p.id,slug:p.slug,name:p.name,description:p.description,pricePaise:p.pricePaise,category:p.category,brand:p.brand,images:p.images.map(({url,alt})=>({url,alt})),variants:p.variants.map(({id,sku,size,color,stock})=>({id,sku,size,color,available:stock>0})),createdAt:p.createdAt});
export const catalog=Router();
catalog.get('/categories',wrap(async(_req,res)=>res.json(await db.category.findMany({select:{name:true,slug:true},orderBy:{name:'asc'}}))));
catalog.get('/brands',wrap(async(_req,res)=>res.json(await db.brand.findMany({select:{name:true,slug:true},orderBy:{name:'asc'}}))));
catalog.get('/products',wrap(async(req,res)=>{
  const v=listQuery.parse(req.query);
  const matching:Prisma.ProductVariantWhereInput={...(v.size?{size:{equals:v.size,mode:'insensitive'}}:{}),...(v.color?{color:{equals:v.color,mode:'insensitive'}}:{})};
  const where:Prisma.ProductWhereInput={published:true,...(v.featured==='true'?{featured:true}:v.featured==='false'?{featured:false}:{}),...(v.q?{OR:[{name:{contains:v.q,mode:'insensitive'}},{description:{contains:v.q,mode:'insensitive'}}]}:{}),...(v.category?{category:{slug:v.category}}:{}),...(v.brand?{brand:{slug:v.brand}}:{}),...(v.minPrice!==undefined||v.maxPrice!==undefined?{pricePaise:{gte:v.minPrice,lte:v.maxPrice}}:{}),...(v.inStock==='true'?{variants:{some:{...matching,stock:{gt:0}}}}:v.inStock==='false'?{AND:[{variants:{some:matching}},{variants:{none:{...matching,stock:{gt:0}}}}]}:v.size||v.color?{variants:{some:matching}}:{})};
  const orderBy:Prisma.ProductOrderByWithRelationInput[]=v.sort==='new'?[{createdAt:'desc'},{id:'asc'}]:[{pricePaise:v.sort==='price-asc'?'asc':'desc'},{id:'asc'}];
  const [rows,total]=await db.$transaction([db.product.findMany({where,include,orderBy,skip:(v.page-1)*v.limit,take:v.limit}),db.product.count({where})],{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
  res.json({items:rows.map(publicProduct),total,page:v.page,limit:v.limit});
}));
catalog.get('/products/:slug',wrap(async(req,res)=>{
  const row=await db.product.findFirst({where:{slug:slug.parse(req.params.slug),published:true},include});
  if(!row)throw new HttpError(404,'Product not found.');res.json(publicProduct(row));
}));
export const adminCatalog=Router();
adminCatalog.use(requireUser,requireAdmin);
const record=(tx:Prisma.TransactionClient,actorId:string,action:string,targetId:string)=>tx.adminEvent.create({data:{actorId,action,targetId}});
const taxonomy=z.object({name,slug}).strict();
adminCatalog.get('/categories',wrap(async(_req,res)=>res.json(await db.category.findMany({orderBy:{name:'asc'},include:{_count:{select:{products:true}}}}))));
adminCatalog.get('/brands',wrap(async(_req,res)=>res.json(await db.brand.findMany({orderBy:{name:'asc'},include:{_count:{select:{products:true}}}}))));
adminCatalog.patch('/categories/:id',wrap(async(req,res)=>{const id=uuid.parse(req.params.id);await db.$transaction(async tx=>{const result=await tx.category.updateMany({where:{id},data:taxonomy.parse(req.body)});if(!result.count)throw new HttpError(404,'Category not found.');await record(tx,res.locals.user.id,'CATEGORY_UPDATE',id);});res.json({message:'Category updated.'});}));
adminCatalog.patch('/brands/:id',wrap(async(req,res)=>{const id=uuid.parse(req.params.id);await db.$transaction(async tx=>{const result=await tx.brand.updateMany({where:{id},data:taxonomy.parse(req.body)});if(!result.count)throw new HttpError(404,'Brand not found.');await record(tx,res.locals.user.id,'BRAND_UPDATE',id);});res.json({message:'Brand updated.'});}));
adminCatalog.delete('/categories/:id',wrap(async(req,res)=>{const id=uuid.parse(req.params.id);await db.$transaction(async tx=>{const result=await tx.category.deleteMany({where:{id,products:{none:{}}}});if(!result.count)throw new HttpError(409,'Category missing or in use.');await record(tx,res.locals.user.id,'CATEGORY_DELETE',id);});res.status(204).end();}));
adminCatalog.delete('/brands/:id',wrap(async(req,res)=>{const id=uuid.parse(req.params.id);await db.$transaction(async tx=>{const result=await tx.brand.deleteMany({where:{id,products:{none:{}}}});if(!result.count)throw new HttpError(409,'Brand missing or in use.');await record(tx,res.locals.user.id,'BRAND_DELETE',id);});res.status(204).end();}));
adminCatalog.post('/categories',wrap(async(req,res)=>res.status(201).json(await db.$transaction(async tx=>{const row=await tx.category.create({data:taxonomy.parse(req.body)});await record(tx,res.locals.user.id,'CATEGORY_CREATE',row.id);return row;}))));
adminCatalog.post('/brands',wrap(async(req,res)=>res.status(201).json(await db.$transaction(async tx=>{const row=await tx.brand.create({data:taxonomy.parse(req.body)});await record(tx,res.locals.user.id,'BRAND_CREATE',row.id);return row;}))));
adminCatalog.get('/products',wrap(async(req,res)=>{const v=z.object({page:z.coerce.number().int().min(1).max(1000).default(1),q:z.string().trim().max(100).optional(),category:uuid.optional(),published:z.enum(['true','false']).optional()}).strict().parse(req.query);const where:Prisma.ProductWhereInput={...(v.category?{categoryId:v.category}:{}),...(v.published!==undefined?{published:v.published==='true'}:{}),...(v.q?{OR:[{name:{contains:v.q,mode:'insensitive'}},{variants:{some:{sku:{contains:v.q,mode:'insensitive'}}}}]}:{})};res.json(await db.product.findMany({where,include,orderBy:[{createdAt:'desc'},{id:'asc'}],take:25,skip:(v.page-1)*25}));}));
const inventoryQuery=z.object({page:z.coerce.number().int().min(1).max(10000).default(1),q:z.string().trim().max(100).optional(),stock:z.enum(['low','out','in','damaged']).optional()}).strict();
const inventoryWhere=(v:z.infer<typeof inventoryQuery>):Prisma.ProductVariantWhereInput=>({...(v.stock==='damaged'?{damagedStock:{gt:0}}:v.stock?{stock:v.stock==='low'?{gt:0,lte:5}:v.stock==='out'?0:{gt:5}}:{}),...(v.q?{OR:[{sku:{contains:v.q,mode:'insensitive'}},{product:{name:{contains:v.q,mode:'insensitive'}}}]}:{})});
const inventoryInclude={product:{select:{name:true,published:true}}} as const;
adminCatalog.get('/inventory',wrap(async(req,res)=>{
 const v=inventoryQuery.parse(req.query),where=inventoryWhere(v);
 const [rows,totals,variants,low,out,damaged]=await db.$transaction([
  db.productVariant.findMany({where,include:inventoryInclude,orderBy:[{stock:'asc'},{id:'asc'}],take:26,skip:(v.page-1)*25}),
  db.productVariant.aggregate({_sum:{stock:true,damagedStock:true}}),
  db.productVariant.count(),db.productVariant.count({where:{stock:{gt:0,lte:5}}}),db.productVariant.count({where:{stock:0}}),db.productVariant.count({where:{damagedStock:{gt:0}}})
 ],{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
 res.json({items:rows.slice(0,25),hasMore:rows.length>25,counts:{available:totals._sum.stock??0,damagedUnits:totals._sum.damagedStock??0,variants,low,out,damaged}});
}));
const csvCell=(v:unknown)=>{let s=String(v??'');if(/^[\s]*[=+\-@\t\r\n]/.test(s)||/^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
adminCatalog.get('/inventory/export',wrap(async(req,res)=>{
 const v=inventoryQuery.omit({page:true}).parse(req.query);
 const rows=await db.productVariant.findMany({where:inventoryWhere({...v,page:1}),include:inventoryInclude,orderBy:[{sku:'asc'},{id:'asc'}],take:10001});
 if(rows.length>10000)throw new HttpError(422,'Export exceeds 10,000 variants. Narrow your filters.');
 const data=[['SKU','Product','Size','Colour','Available units','Damaged units','Publication'],...rows.map(x=>[x.sku,x.product.name,x.size,x.color,x.stock,x.damagedStock,x.product.published?'Published':'Draft'])].map(row=>row.map(csvCell).join(',')).join('\r\n');
 res.set({'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="lumiere-inventory.csv"','Cache-Control':'private, no-store'}).send('\uFEFF'+data);
}));
adminCatalog.get('/variants/:id/movements',wrap(async(req,res)=>{
 const id=uuid.parse(req.params.id),{page}=z.object({page:z.coerce.number().int().min(1).max(10000).default(1)}).strict().parse(req.query);
 if(!await db.productVariant.findUnique({where:{id},select:{id:true}}))throw new HttpError(404,'Variant not found.');
 const rows=await db.stockMovement.findMany({where:{variantId:id},orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(page-1)*25,take:26});
 res.json({items:rows.slice(0,25),hasMore:rows.length>25});
}));
adminCatalog.post('/products',wrap(async(req,res)=>{
  const {images,variants,...data}=product.parse(req.body);
  const [category,brand]=await Promise.all([db.category.findUnique({where:{id:data.categoryId}}),db.brand.findUnique({where:{id:data.brandId}})]);
  if(!category||!brand)throw new HttpError(400,'Unknown category or brand.');
  res.status(201).json(await db.$transaction(async tx=>{const row=await tx.product.create({data:{...data,images:{create:images.map((img,position)=>({...img,position}))},variants:{create:variants}},include});for(const v of row.variants)await recordStock(tx,v,v.stock,0,{kind:'INITIAL_STOCK',reason:'New product variant opening stock',actor:res.locals.user});await record(tx,res.locals.user.id,'PRODUCT_CREATE',row.id);return row;}));
}));
adminCatalog.patch('/products/:id',wrap(async(req,res)=>{
  const id=uuid.parse(req.params.id);
  const data=z.object({name:name.optional(),description:z.string().trim().min(1).max(4000).optional(),pricePaise:z.number().int().min(1).max(100000000).optional(),published:z.boolean().optional(),categoryId:uuid.optional(),brandId:uuid.optional()}).strict().parse(req.body);
  const updated=await db.$transaction(async tx=>{await tx.$queryRaw `SELECT "id" FROM "Product" WHERE "id" = ${id} FOR UPDATE`;
  const row=await tx.product.findUnique({where:{id},include:{_count:{select:{images:true,variants:true}}}});
  if(!row)throw new HttpError(404,'Product not found.');
  if(data.published&&(row._count.images===0||row._count.variants===0))throw new HttpError(400,'A product needs imagery and variants before publication.');
  if(data.categoryId&&!(await tx.category.findUnique({where:{id:data.categoryId}})))throw new HttpError(400,'Unknown category.');
  if(data.brandId&&!(await tx.brand.findUnique({where:{id:data.brandId}})))throw new HttpError(400,'Unknown brand.');
  const result=await tx.product.update({where:{id},data,include});await record(tx,res.locals.user.id,data.published===undefined?'PRODUCT_UPDATE':data.published?'PRODUCT_PUBLISH':'PRODUCT_UNPUBLISH',id);return result;});res.json(updated);
}));
const reason=z.string().trim().min(3).max(500);
adminCatalog.patch('/variants/:id/stock',wrap(async(req,res)=>{
 const id=uuid.parse(req.params.id),data=z.object({stock:z.number().int().min(0).max(1000000),expectedStock:z.number().int().min(0),reason}).strict().parse(req.body);
 await db.$transaction(async tx=>{
  const before=await lockStock(tx,id);
  if(before.stock!==data.expectedStock)throw new HttpError(409,'Stock changed. Refresh and retry.');
  if(before.stock===data.stock)throw new HttpError(400,'Stock is unchanged.');
  await moveStock(tx,before,data.stock-before.stock,0,{kind:'ADJUSTMENT',reason:data.reason,actor:res.locals.user});
  await record(tx,res.locals.user.id,'STOCK_UPDATE',id);
 });res.json({message:'Stock updated.'});
}));
adminCatalog.post('/variants/:id/adjustments',wrap(async(req,res)=>{
 const id=uuid.parse(req.params.id),v=z.object({kind:z.enum(['RECEIVE','REMOVE','DAMAGE','RECOVER','DISPOSE']),quantity:z.number().int().min(1).max(1000000),expectedStock:z.number().int().min(0),expectedDamaged:z.number().int().min(0),reason}).strict().parse(req.body);
 await db.$transaction(async tx=>{
  const before=await lockStock(tx,id);
  if(before.stock!==v.expectedStock||before.damagedStock!==v.expectedDamaged)throw new HttpError(409,'Stock changed. Refresh and retry.');
  const deltas={RECEIVE:[v.quantity,0],REMOVE:[-v.quantity,0],DAMAGE:[-v.quantity,v.quantity],RECOVER:[v.quantity,-v.quantity],DISPOSE:[0,-v.quantity]};
  const [a,d]=deltas[v.kind];
  await moveStock(tx,before,a,d,{kind:v.kind,reason:v.reason,actor:res.locals.user});
  await record(tx,res.locals.user.id,'STOCK_'+v.kind,id);
 });res.json({message:'Inventory adjustment recorded.'});
}));

adminCatalog.get('/products/:id',wrap(async(req,res)=>{const p=await db.product.findUnique({where:{id:uuid.parse(req.params.id)},include});if(!p)throw new HttpError(404,'Product not found.');res.json(p);}));
adminCatalog.put('/products/:id/images',wrap(async(req,res)=>{
 const id=uuid.parse(req.params.id),images=product.shape.images.parse(req.body);
 await db.$transaction(async tx=>{await tx.$queryRaw `SELECT "id" FROM "Product" WHERE "id" = ${id} FOR UPDATE`;const p=await tx.product.findUnique({where:{id}});if(!p)throw new HttpError(404,'Product not found.');if(p.published&&!images.length)throw new HttpError(409,'Unpublish before removing all images.');await tx.productImage.deleteMany({where:{productId:id}});await tx.productImage.createMany({data:images.map((img,position)=>({...img,productId:id,position}))});await record(tx,res.locals.user.id,'PRODUCT_IMAGES_UPDATE',id);});res.json({message:'Images updated.'});
}));
adminCatalog.post('/products/:id/variants',wrap(async(req,res)=>{const productId=uuid.parse(req.params.id),data=variant.parse(req.body);if(!(await db.product.findUnique({where:{id:productId}})))throw new HttpError(404,'Product not found.');res.status(201).json(await db.$transaction(async tx=>{const row=await tx.productVariant.create({data:{...data,productId}});await recordStock(tx,row,row.stock,0,{kind:'INITIAL_STOCK',reason:'New variant opening stock',actor:res.locals.user});await record(tx,res.locals.user.id,'VARIANT_CREATE',row.id);return row;}));}));
adminCatalog.delete('/products/:id',wrap(async(req,res)=>{
 const id=uuid.parse(req.params.id);
 // Preserve historical order and cart references. Archive rather than hard delete.
 await db.$transaction(async tx=>{const result=await tx.product.updateMany({where:{id},data:{published:false}});if(!result.count)throw new HttpError(404,'Product not found.');await record(tx,res.locals.user.id,'PRODUCT_ARCHIVE',id);});res.json({message:'Product archived (unpublished).'});
}));
