// SPDX-License-Identifier: AGPL-3.0-only
#include "dynamics.h"
using namespace ct;
namespace {
enum { Amount, Mix, Threshold, Ratio, Attack, Release, Makeup, Direct, Knee, Rms, Precomp, Lowcut, Highcut, Auto, Listen, Wet, Dry };
struct Glue : Base {
    // direct：照畫面上的門檻與比例算。0 是舊版的單一強度鈕，會同時挪動門檻和比例。
    static constexpr ct_param table[]={
        {"amount","壓縮量","%",0,100,45,0.1f,0},
        {"mix","混合","%",0,100,100,0.1f,2},
        {"threshold","門檻","dB",-60,12,-22,0.1f,1},
        {"ratio","比例",":1",1,100,3,0.1f,1},
        {"attack","起音","ms",0,500,12,0.1f,1},
        {"release","釋放","ms",0,5000,120,1,1},
        {"makeup","自動補償","%",0,100,65,1,1},
        {"direct","直接數值","",0,1,0,1,1},
        {"knee","拐點","dB",0,24,8,0.1f,1},
        {"rms","RMS 長度","ms",0,100,5,0.1f,1},
        {"precomp","提前","ms",0,20,0,0.1f,1},
        {"lowcut","偵測低切","Hz",20,2000,75,1,1},
        {"highcut","偵測高切","Hz",1000,20000,20000,1,1},
        {"auto","自動釋放","",0,1,0,1,1},
        {"listen","只聽偵測","",0,1,0,1,1},
        {"wet","壓縮後音量","dB",-60,12,0,0.1f,1},
        {"dry","原音音量","dB",-60,12,-60,0.1f,1},bypass};
    double energy=0,comp=0,hp[2]{},lp[2]{},slow=0;
    double ahead=0; // prepare 前設好，之後固定
    std::vector<std::array<float,2>> line;
    int pos=0;
    void configure(const std::atomic<float>* v){ahead=v[Precomp].load();}
    void init(){
        delay=int(std::round(ahead*.001*sr));
        line.assign(delay,{0.f,0.f});
    }
    void reset(){
        hp[0]=hp[1]=lp[0]=lp[1]=energy=comp=slow=0;pos=0;
        std::fill(line.begin(),line.end(),std::array<float,2>{0.f,0.f});
    }
    static double level(double d){return d<=-60?0:amp(d);} // 拉到底是關掉
    void step(const double* x,const double* key,double* y,const double* p){
        double power=0,heard[2]{},in[2]={x[0],x[1]};
        const double low=coef(sr,1000/(2*pi*p[Lowcut])), high=p[Highcut]<19999?coef(sr,1000/(2*pi*p[Highcut])):1;
        for(int c=0;c<ch;++c){
            follow(hp[c],key[c],low);
            heard[c]=key[c]-hp[c];
            if(high<1){follow(lp[c],heard[c],high);heard[c]=lp[c];}
            power=std::max(power,sq(heard[c]));
        }
        follow(energy,power,coef(sr,p[Rms]));
        if(delay){
            auto& f=line[pos];
            for(int c=0;c<ch;++c){
                in[c]=safe(f[c]);
                const float sample=original[c];original[c]=f[c];f[c]=sample;
            }
            if(++pos==delay)pos=0;
        }
        const bool direct=p[Direct]>=.5;
        const double amount=p[Amount]*.01, slope=direct?(p[Ratio]>=99.95?1:1-1/p[Ratio]):1-1/(1+amount*(p[Ratio]-1));
        const double threshold=direct?p[Threshold]:p[Threshold]+(0.45-amount)*18;
        const double over=db(std::sqrt(energy))-threshold, k=p[Knee]*.5;
        // Soft knee with a continuous first derivative.
        const double target=slope*(over<=-k?0:over<k?sq(over+k)/(4*k):over);
        double release=p[Release];
        if(p[Auto]>=.5){
            // 壓得越久放得越慢：短暫的峰值照設定放開，長句子最多慢到四倍。
            follow(slow,target,coef(sr,target>slow?400:1200));
            release*=1+3*std::clamp(slow/std::max(gr,1e-3),0.,1.);
        }
        follow(gr,target,coef(sr,target>gr?p[Attack]:release));
        // Compensate a nominal -16 dBFS vocal, cap room-tone lift.
        follow(comp,std::clamp((-16-threshold)*slope,0.,9.)*p[Makeup]*.01,coef(sr,35));
        const double gain=1+p[Mix]*.01*(amp(comp-gr)-1);
        if(p[Listen]>=.5){for(int c=0;c<ch;++c)y[c]=heard[c];return;}
        const double wet=p[Wet]?level(p[Wet]):1, dry=level(p[Dry]), total=gain*wet+dry;
        for(int c=0;c<ch;++c)y[c]=in[c]*total;
    }
};
}
CT_INSTANCE(glue,Glue)
CT_SIDE(glue)
