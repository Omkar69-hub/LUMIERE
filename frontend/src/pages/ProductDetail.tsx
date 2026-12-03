import { useState,useRef } from 'react';
import { useQuery,useQueryClient } from '@tanstack/react-query';
import { Link,useParams } from 'react-router-dom';
import { api,ApiError,type User } from '../services/api';
import { StoreHeader } from '../components/StoreHeader';
import { getProduct,formatPrice,type Product } from '../features/catalog/api';
function ProductView({p}:{p:Product}){
 const [image,setImage]=useState(0),[selected,setSelected]=useState('');
 const swipe=useRef<{x:number;y:number}|null>(null);
 const shift=(d:number)=>{if(p.images.length)setImage(i=>(i+d+p.images.length)%p.images.length);};
 const v=p.variants.find(x=>x.id===selected);
 const sizeOrder = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'];

const sizeRank = (size: string) => {
  const index = sizeOrder.indexOf(size.toUpperCase());
  return index === -1 ? 999 : index;
};

const sortedVariants = [...p.variants].sort(
  (a, b) => sizeRank(a.size) - sizeRank(b.size)
);
 const [quantity,setQuantity]=useState(1),[busy,setBusy]=useState(false),[feedback,setFeedback]=useState(''),[error,setError]=useState('');
 const client=useQueryClient();
 const session=useQuery({queryKey:['session'],queryFn:()=>api<{user:User}>('/users/me'),retry:false});
 async function save(mode:'cart'|'wishlist'){if(busy)return;setBusy(true);setError('');setFeedback('');try{if(mode==='cart'){if(!v?.available)return;await api('/cart/items','PUT',{variantId:v.id,quantity});}else await api('/wishlist/items/'+p.id,'PUT');await client.invalidateQueries({queryKey:[mode]});setFeedback(mode==='cart'?'Shopping bag updated.':'Piece saved.');}catch(e){setError(e instanceof Error?e.message:'Unable to save.');}finally{setBusy(false);}}

 return <div className="detail-layout"><section><div className="detail-photo gallery-motion" onPointerDown={e=>{if(e.pointerType==='touch')swipe.current={x:e.clientX,y:e.clientY};}} onPointerCancel={()=>{swipe.current=null;}} onPointerUp={e=>{const s=swipe.current;swipe.current=null;if(s&&p.images.length>1&&Math.abs(e.clientX-s.x)>45&&Math.abs(e.clientX-s.x)>Math.abs(e.clientY-s.y))shift(e.clientX<s.x?1:-1);}}>{p.images[image]?<img key={image} src={p.images[image].url} alt={p.images[image].alt} width={600} height={800} fetchPriority="high"/>:<p>Image unavailable</p>}</div>{p.images.length>1&&<div className="between gallery-controls"><button type="button" onClick={()=>shift(-1)} aria-label="Previous product image">←</button><span aria-live="polite">{image+1} / {p.images.length}</span><button type="button" onClick={()=>shift(1)} aria-label="Next product image">→</button></div>}<div className="thumbnail-row">{p.images.map((img,i)=><button key={i} type="button" aria-label={'View image '+(i+1)} aria-pressed={image===i} onClick={()=>setImage(i)}><img src={img.url} alt={img.alt}/></button>)}</div></section><section className="detail-copy"><p className="eyebrow">{p.brand.name} / {p.category.name}</p><h1>{p.name}</h1><p className="detail-price">{formatPrice(p.pricePaise)}</p><p>{p.description}</p><fieldset><legend>Choose size and colour</legend><div className="variant-grid">{sortedVariants.map(item=><label key={item.id} className="variant-option"><input type="radio" name="variant" value={item.id} checked={selected===item.id} disabled={!item.available} onChange={()=>setSelected(item.id)}/>{item.size} / {item.color}{!item.available?' — sold out':''}</label>)}</div></fieldset>{v&&<p role="status">SKU: {v.sku} · In stock</p>}{session.isPending?<p>Checking account…</p>:session.data?<div className="purchase-controls"><label>Quantity<select value={quantity} onChange={e=>setQuantity(Number(e.target.value))}>{Array.from({length:20},(_,i)=><option key={i+1}>{i+1}</option>)}</select></label><button className="primary" disabled={!v?.available||busy} onClick={()=>void save('cart')}>Add / update bag</button><button className="wishlist-action" disabled={busy} onClick={()=>void save('wishlist')}><span aria-hidden="true">♡ </span>Save to wishlist</button>{feedback&&<p className="purchase-success" role="status"><span aria-hidden="true">✓ </span>{feedback}</p>}{error&&<p role="alert" className="error">{error}</p>}</div>:session.error instanceof ApiError&&session.error.status===401?<p><Link to="/login">Sign in</Link> to save or add pieces to your bag.</p>:<p role="alert">Unable to verify account.</p>}<div className="detail-policy"><Link to="/shipping">Shipping information</Link> · <Link to="/returns">Returns information</Link></div><Link to="/shop">Back to collection</Link></section></div>;
}
export function ProductDetail(){const {slug=''}=useParams();const product=useQuery({queryKey:['product',slug],queryFn:()=>getProduct(slug),enabled:!!slug});return <main className="store"><StoreHeader/>{product.isPending?<p role="status">Loading product…</p>:product.isError?<p role="alert">{product.error.message}</p>:<ProductView key={product.data.id} p={product.data}/>}</main>}
