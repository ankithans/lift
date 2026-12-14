export const vertexShader = `
varying vec2 screen;
void main(){
  screen = uv;
  gl_Position = vec4(position.xy,0.,1.);
}
`

export const fragmentShader = `
varying vec2 screen;
uniform sampler2D sky, surface, land;
uniform vec3 tint;
uniform float time, aspect, radius, angle, sunlight, tilt, longitude, visibility, offsetX, offsetY;
uniform bool hasLand, ringed;

mat2 turn(float a) {
  float c=cos(a),s=sin(a);
  return mat2(c,s,-s,c);
}
float noise(vec2 p) {
  return fract(52.982 * fract(dot(p,vec2(.06711056,.00583715))));
}
vec3 stars(vec2 p,float strength) {
  vec2 cell=floor(p);
  vec2 star=vec2(noise(cell),noise(cell.yx+23.));
  float size=noise(cell+star*11.);
  float d=length(fract(p)-(.12+.76*star))*strength;
  float core=1.-smoothstep(.1,1.4,d);
  return mix(vec3(.66,.8,1.),vec3(1.,.86,.67),star.y)*size*size*(core+.23*exp(-d*.65));
}
float relief(vec3 n) {
  n.yz=turn(-tilt)*n.yz;
  vec2 uv=vec2(atan(n.x,n.z)*.159154943+longitude+time*.002, .5+asin(clamp(n.y,-1.,1.))*.318309886);
  return texture2D(surface,uv,-.35).r;
}
vec3 sphere(vec2 pos,vec3 sun,float r,vec3 atmosphere,vec3 backdrop,bool rings) {
  vec2 q=pos/r;
  float d=length(pos)-r;
  float edge=max(.00045,fwidth(d));
  vec3 n=vec3(q,sqrt(max(0.,1.-dot(q,q))));
  float facing=dot(normalize(q),normalize(sun.xy));
  float strength=smoothstep(-.22,1.,facing);
  float height=max(d,0.);
  float glow=strength*(.48*exp(-height*530.)+.18*exp(-height*130.)+.11*exp(-height*33.));
  vec3 color=backdrop+atmosphere*glow;
  if(d<edge) {
    float rock=relief(n);
    float diffuse=dot(n,sun);
    if(r>.18) {
      vec2 gradient=vec2(dFdx(rock),dFdy(rock));
      diffuse+=.72*clamp(dot(gradient,sun.xy),-.23,.23);
    }
    float light=smoothstep(-.095,.21,diffuse);
    float rim=pow(1.-n.z,4.);
    float albedo=clamp(1.76*rock-.58,.06,1.);
    vec3 day=mix(atmosphere,vec3(1.),.48)*albedo*sqrt(max(.03,diffuse));
    vec3 night=(.018+.052*rock)*mix(vec3(.29,.46,.77),atmosphere,.33);
    vec3 surfaceColor=mix(night,day,light)+strength*atmosphere*(rim*.6+.27*pow(1.-n.z,13.));
    color=mix(color,surfaceColor,1.-smoothstep(-edge,edge,d));
  }
  if(rings){
    vec3 hit=vec3(q,q.y*3.2);
    float dist=length(hit);
    if(dist>1.22 && dist<2.34 && (d>=0. || hit.z>n.z)){
      float lines=.57+.12*sin(dist*51.)+.17*sin(dist*127.)+.09*sin(dist*349.);
      float fade=smoothstep(1.22,1.58,dist)*(1.-smoothstep(2.02,2.34,dist))*smoothstep(.016,.03,abs(dist-1.98));
      float shadow=dot(hit,sun)<0.?smoothstep(.92,1.06,length(cross(hit,sun))):1.;
      color=mix(color,atmosphere*(.1+shadow*.73)*lines,fade*.78);
    }
  }
  return color;
}
void main() {
  float wide=smoothstep(.79,1.2,aspect);
  vec2 view=vec2((screen.x-.5)*aspect,screen.y-.5);
  vec2 uv=turn(-.57+.013*sin(.023*time))*view+vec2(.43+time*.00043,.53);
  float nebula=texture2D(sky,uv*vec2(.46,.83)).r;
  vec3 space=vec3(.007,.014,.028)+vec3(.064,.109,.19)*nebula;
  space+=stars(uv*42.,46.)*.78 + stars(uv*91.+.37,25.)*.28;
  vec2 world=view+vec2(.26,-.08)*wide;
  vec2 pivot=vec2(offsetX+.035*sin(.039*time),offsetY+.009*sin(time*.051));
  float roll=angle+.055*sin(time*.044);
  vec2 p=turn(roll)*(world-pivot);
  vec3 sun=normalize(vec3(-.75+.25*sin(.058*time),1.,sunlight));
  vec3 color=sphere(p,sun,radius,tint,space,ringed);
  if (!hasLand) {
    vec2 moon=world-vec2(-sign(offsetX)*.149+.061*sin(.033*time),-.071+.014*sin(.045*time));
    color=sphere(moon,sun,.019,tint,color,false);
  }
  vec2 sunbeam=p-normalize(sun.xy)*(radius+.002+.006*sin(.062*time));
  float flare=.84*exp(-length(sunbeam)*440.)+.17*exp(-length(sunbeam)*62.);
  flare+=.21*exp(-abs(sunbeam.y)*2300.-abs(sunbeam.x)*29.);
  color+=mix(tint,vec3(1.),.64)*flare*smoothstep(radius-.002,radius+.001,length(p));
  float openSky=1.;
  if(hasLand){
    float horizon=world.y+.102;
    float haze=exp(-abs(horizon)*22.);
    float cloud=texture2D(sky,world*vec2(1.2,3.7)+vec2(time*.0031,.9)).r;
    color+=tint*haze*(.128+.26*cloud);
    float mist=sin(9.*world.x+time*.07)+.48*sin(39.*world.x+time*.17);
    float curtain=texture2D(sky,vec2(world.x*1.6+.009*time+horizon*.22+.015*mist, .44+mist*.04+horizon*.48)).r;
    color+=tint*curtain*.13*exp(-abs(horizon-.067-.016*mist)*18.);
    vec2 groundUV=vec2(view.x/aspect,horizon/(.8*aspect))+.5;
    if(groundUV.y<1.){
      vec4 peak=texture2D(land,groundUV,-.5);
      vec3 terrain=peak.rgb*mix(vec3(.83,.85,.93),tint,.31);
      terrain+=tint*cloud*haze*.039;
      openSky=1.-peak.a;
      terrain=mix(vec3(.006,.015,.032),terrain,smoothstep(0.,.23,groundUV.y));
      color=mix(color,terrain,peak.a);
    }
  }
  float transit=fract(time/47.+longitude);
  vec2 vessel=world-vec2((transit-.5)*.82,-.098+.035*sin(transit*3.14+tilt));
  float point=.74*exp(-length(vessel)*1740.)+.12*exp(-length(vessel)*260.);
  color+=openSky*vec3(1.,.81,.52)*point*(1.+.75*pow(max(0.,sin(3.5*time)),20.));
  color*=1.-.82*exp(-length(vec2(view.x,view.y+.014))*55.)*(1.-wide);
  vec2 streak=turn(.55)*view;
  float age=fract((time+7.)/21.);
  vec2 delta=streak-vec2(.46-age*12.,.055+.14*sin(floor((time+7.)/21.)*41.));
  color+=openSky*vec3(.68,.84,1.)*exp(-abs(delta.y)*2750.-abs(delta.x)*20.)*smoothstep(-.001,.002,delta.x);
  color=mix(space,color,visibility);
  color+=(noise(gl_FragCoord.xy)-.5)/255.;
  gl_FragColor=vec4(color,1.);
}
`
