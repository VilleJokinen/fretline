use symphonia::core::{audio::SampleBuffer, codecs::DecoderOptions, formats::FormatOptions, io::MediaSourceStream, meta::MetadataOptions, probe::Hint};
use std::time::Instant;
fn main(){
  for path in std::env::args().skip(1){
    let t=Instant::now();
    let f=std::fs::File::open(&path).unwrap();
    let mss=MediaSourceStream::new(Box::new(f),Default::default());
    let mut hint=Hint::new(); if let Some(e)=path.rsplit('.').next(){hint.with_extension(e);}
    let probed=symphonia::default::get_probe().format(&hint,mss,&FormatOptions{enable_gapless:std::env::var("GAPLESS").is_ok(),..Default::default()},&MetadataOptions::default()).unwrap();
    let mut fmt=probed.format;
    let tr=fmt.default_track().unwrap(); let id=tr.id;
    let p=tr.codec_params.clone();
    let mut dec=symphonia::default::get_codecs().make(&p,&DecoderOptions::default()).unwrap();
    let mut out=Vec::<f32>::new(); let mut frames=0u64; let mut buf:Option<SampleBuffer<f32>>=None; let mut peak=0f32;
    loop{
      let pk=match fmt.next_packet(){Ok(p)=>p,Err(_)=>break};
      if pk.track_id()!=id{continue}
      let d=match dec.decode(&pk){Ok(d)=>d,Err(e)=>{eprintln!("err {e}");continue}};
      if buf.is_none(){buf=Some(SampleBuffer::new(d.capacity() as u64,*d.spec()));}
      let b=buf.as_mut().unwrap(); b.copy_interleaved_ref(d);
      for s in b.samples(){peak=peak.max(s.abs())} if std::env::var("DUMP").is_ok(){out.extend_from_slice(b.samples());}
      frames+=b.samples().len() as u64/ p.channels.map(|c|c.count()).unwrap_or(2) as u64;
    }
    if std::env::var("DUMP").is_ok(){let bytes:Vec<u8>=out.iter().flat_map(|x|x.to_le_bytes()).collect(); std::fs::write(format!("{path}.raw"),bytes).unwrap();}
    println!("{path}: n_frames(header)={:?} decoded={frames} rate={:?} ch={:?} peak={peak:.3} {:.2}s",p.n_frames,p.sample_rate,p.channels.map(|c|c.count()),t.elapsed().as_secs_f32());
  }
}
