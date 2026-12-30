// SPDX-License-Identifier: AGPL-3.0-only
// 鎮水降噪：壓掉風扇、冷氣、電流聲這類一直都在的底噪。沒有用模型，全部是公開的傳統做法：
//   底噪估計：最小值統計。R. Martin, "Noise power spectral density estimation based on optimal smoothing
//             and minimum statistics", IEEE Trans. Speech Audio Process. 9(5), 2001（這裡用固定平滑係數的簡化版）。
//   增益：log-MMSE 與 decision-directed 先驗訊噪比。Y. Ephraim, D. Malah, IEEE Trans. ASSP 33(2), 1985。
// 對付不了：說話聲、鍵盤聲、狗叫這類忽然出現的聲音。
#include "ct.h"
#include <algorithm>
#include <atomic>
#include <cmath>
#include <complex>
#include <new>
#include <vector>

namespace {
constexpr ct_param params[]={
    {"amount","最多降多少（48 kHz 延遲 42.67 ms）","dB",0,30,14,.1f,0},
    {"protect","人聲保護","%",0,100,70,1,0},
    {"level","底噪上限，比這大聲的不當底噪","dB",-70,-30,-40,1,1},
    {"bypass","旁通","",0,1,0,1,-1}
};
constexpr int count=sizeof(params)/sizeof(*params);
constexpr double pi=3.141592653589793;
static_assert(std::atomic<float>::is_always_lock_free);
double db(double power) { return 10*std::log10(std::max(1e-12,power)); }

// 指數積分 E1，Abramowitz & Stegun 5.1.53 與 5.1.56。
double e1(double x) {
    if(x<=1) return -std::log(x)-.57721566+x*(.99999193+x*(-.24991055+x*(.05519968+x*(-.00976004+x*.00107857))));
    double top=x*(x*(x*(x+8.5733287401)+18.0590169730)+8.6347608925)+.2677737343;
    double low=x*(x*(x*(x+9.5733223454)+25.6329561486)+21.0996530827)+3.9584969228;
    return std::exp(-x)/x*top/low;
}

struct Engine {
    using Complex=std::complex<double>;
    static constexpr int blocks=24;     // 最小值看最近 24 小段，合計約 15 秒；太短的話小聲的長音會被當成底噪
    static constexpr double bias=3.4;   // 最小值比平均低多少，用白噪音量的；取比實測稍低，寧可少降也不傷小聲的長音
    std::atomic<float> target[count], meter[3];
    int channels=0,size=0,hop=0,bins=0,pos=0,frames=0,span=0,filled=0,block=0,sounding=0;
    double amount=0,step=0,noiseLevel=-120,cut=0,hopPeak=0;
    bool first=true;
    struct Lane { std::vector<float> dry; std::vector<double> ola; std::vector<Complex> spectrum; } lanes[2];
    std::vector<double> window,power,smooth,lowest,noise,clean,gain,past;
    std::vector<int> reversed;
    std::vector<Complex> roots;

    Engine() { for(int i=0;i<count;++i) target[i]=params[i].default_value; clearMeters(); }
    void clearMeters() { meter[0]=-120; meter[1]=-120; meter[2]=0; }
    void prepare(double rate,int ch) {
        channels=ch;
        size=256;
        while(size<rate*.032) size*=2;
        hop=size/4; bins=size/2+1;
        span=std::max(1,int(.64*rate/hop));
        step=30/(rate*.02);
        window.resize(size); reversed.assign(size,0); roots.resize(size/2);
        for(int i=0;i<size;++i) {
            window[i]=std::sin(pi*(i+.5)/size);
            reversed[i]=(reversed[i/2]>>1)|((i&1)?size/2:0);
            if(i<size/2) roots[i]=std::polar(1.,-2*pi*i/size);
        }
        for(auto* v:{&power,&smooth,&lowest,&noise,&clean,&gain}) v->resize(bins);
        past.resize(size_t(bins)*blocks);
        for(int c=0;c<ch;++c) { lanes[c].dry.resize(size); lanes[c].ola.resize(size); lanes[c].spectrum.resize(size); }
        reset();
    }
    void reset() {
        pos=frames=filled=block=sounding=0; first=true; noiseLevel=-120; cut=hopPeak=0; clearMeters();
        for(auto* v:{&power,&smooth,&noise,&clean}) std::fill(v->begin(),v->end(),0.);
        std::fill(gain.begin(),gain.end(),1.);
        std::fill(lowest.begin(),lowest.end(),1e30);
        std::fill(past.begin(),past.end(),1e30);
        for(int c=0;c<channels;++c) {
            std::fill(lanes[c].dry.begin(),lanes[c].dry.end(),0.f);
            std::fill(lanes[c].ola.begin(),lanes[c].ola.end(),0.);
        }
    }
    void fft(std::vector<Complex>& x,bool inverse) {
        for(int half=1;half<size;half*=2) {
            int stride=size/(2*half);
            for(int i=0;i<size;i+=2*half) for(int j=0;j<half;++j) {
                auto root=roots[j*stride];
                auto a=x[i+j],b=x[i+j+half]*(inverse?std::conj(root):root);
                x[i+j]=a+b; x[i+j+half]=a-b;
            }
        }
    }
    void estimate(double cap) {
        // 分段記最小值：目前這段加上前幾段，滿一段就換下一格。
        for(int k=0;k<bins;++k) {
            smooth[k]=sounding>5?.85*smooth[k]+.15*power[k]:power[k];  // 剛從靜音回來就重新起算
            lowest[k]=std::min(lowest[k],smooth[k]);
        }
        ++frames;
        // 剛開始看過的格數少，最小值沒低那麼多，補償也跟著小。
        double seen=std::min<double>(frames,double(span)*blocks);
        double scale=1+(bias-1)*std::min(1.,std::log(seen)/std::log(double(span)*blocks));
        double total=0;
        for(int k=0;k<bins;++k) {
            double low=lowest[k];
            for(int b=0;b<blocks-1;++b) low=std::min(low,past[size_t(b)*bins+k]);
            noise[k]=low*scale;
            total+=noise[k]*(k&&k<bins-1?2:1);
        }
        if(++filled==span) {
            std::copy(lowest.begin(),lowest.end(),past.begin()+size_t(block)*bins);
            std::fill(lowest.begin(),lowest.end(),1e30);
            block=(block+1)%(blocks-1); filled=0;
        }
        double level=total/(double(size)*size*.5);
        if(level>cap) { double k=cap/level; for(auto& v:noise) v*=k; level=cap; }
        noiseLevel=db(level);
    }
    void frame(double depth,double protect,double cap) {
        for(int c=0;c<channels;++c) {
            auto& l=lanes[c];
            for(int i=0;i<size;++i) l.spectrum[reversed[i]]=window[i]*std::clamp(double(l.dry[(pos+i)&(size-1)]),-64.,64.);
            fft(l.spectrum,false);
        }
        double loud=0,floorPower=0;
        for(int k=0;k<bins;++k) {
            double e=0;
            for(int c=0;c<channels;++c) e+=std::norm(lanes[c].spectrum[k]);
            power[k]=e/channels;
            loud+=power[k];
        }
        // 片段之間的空白是全靜音，混進來最小值會變成 0，後面好幾秒都不降噪。整個窗都有聲音才更新。
        sounding=hopPeak>1e-5?std::min(sounding+1,8):0;
        hopPeak=0;
        if(sounding>4) estimate(cap);
        for(double v:noise) floorPower+=v;
        // 有人聲時底噪會被蓋住，少降一點，氣音和泛音比較完整。
        double voice=std::clamp((db(loud/(floorPower+1e-20))-6)/14,0.,1.);
        double lowestGain=std::pow(10,-depth*(1-.5*protect*voice)/20);
        double over=1.6-.6*protect;
        double before=0,after=0;
        for(int k=0;k<bins;++k) {
            double n=noise[k]*over+1e-20;
            double post=std::min(power[k]/n,1e4);
            double prior=std::max(.96*clean[k]/n+.04*std::max(post-1,0.),.0032);
            double ratio=prior/(1+prior);
            double g=std::min(1.,ratio*std::exp(.5*e1(std::max(1e-8,ratio*post))));
            clean[k]=g*g*power[k];
            gain[k]=std::max(g,lowestGain);
        }
        double left=gain[0];
        for(int k=0;k<bins;++k) {
            double here=gain[k],right=gain[std::min(bins-1,k+1)],g=.25*left+.5*here+.25*right;
            left=here;
            before+=power[k]; after+=g*g*power[k];
            for(int c=0;c<channels;++c) {
                auto& x=lanes[c].spectrum;
                x[k]*=g;
                if(k&&k<bins-1) x[size-k]=std::conj(x[k]);
            }
        }
        cut=before>1e-9?std::clamp(db(before/(after+1e-20)),0.,60.):0;
        for(int c=0;c<channels;++c) {
            auto& l=lanes[c];
            for(int i=0;i<size;++i) if(reversed[i]>i) std::swap(l.spectrum[i],l.spectrum[reversed[i]]);
            fft(l.spectrum,true);
            // 正弦窗平方、四分之三重疊，總和剛好是 2。
            for(int i=0;i<size;++i) l.ola[(pos+i)&(size-1)]+=window[i]*l.spectrum[i].real()/(2.*size);
        }
    }
    void process(float** data,int n) {
        double goal=target[3]>=.5f?0:target[0].load(),protect=target[1]*.01,cap=std::pow(10,target[2]*.1);
        double peak=0;
        for(int i=0;i<n;++i) {
            amount+=first?goal-amount:std::clamp(goal-amount,-step,step);
            first=false;
            // 環形緩衝裡最舊的樣本在 pos，也是這次要輸出的位置。
            if(pos%hop==0) frame(amount,protect,cap);
            double mix=std::min(1.,amount);  // 0 dB 時完全照原音輸出
            for(int c=0;c<channels;++c) {
                auto& l=lanes[c];
                float x=std::isfinite(data[c][i])?data[c][i]:0.f;
                double dry=l.dry[pos];
                data[c][i]=mix==0?float(dry):float(dry+mix*(l.ola[pos]-dry));
                l.dry[pos]=x; l.ola[pos]=0;
                hopPeak=std::max(hopPeak,std::abs(double(x)));
                peak=std::max(peak,double(x)*x);
            }
            pos=(pos+1)&(size-1);
        }
        meter[0]=float(db(peak)); meter[1]=float(noiseLevel); meter[2]=float(amount>0?cut:0);
    }
};
} // namespace
void* ct_hush_create() { return new(std::nothrow) Engine; }
void ct_hush_destroy(void* h) { delete static_cast<Engine*>(h); }
const ct_param* ct_hush_params(int* n) { if(n) *n=count; return params; }
int ct_hush_prepare(void* h,double rate,int block,int ch) {
    if(!h || !(rate>=8000 && rate<=384000) || block<=0 || ch<1 || ch>2) return 0;
    auto& e=*static_cast<Engine*>(h);
    try { e.prepare(rate,ch); return 1; }
    catch(...) { e.channels=0; e.size=0; return 0; }
}
void ct_hush_set_param(void* h,int i,float v) {
    if(!h || i<0 || i>=count || !std::isfinite(v)) return;
    auto& p=params[i];
    static_cast<Engine*>(h)->target[i]=p.max_value==1 ? float(v>=.5f) : std::clamp(v,p.min_value,p.max_value);
}
void ct_hush_process(void* h,float** data,int n) {
    if(!h || !data || n<=0) return;
    auto& e=*static_cast<Engine*>(h);
    if(!e.channels || !data[0] || (e.channels==2 && !data[1])) return;
    e.process(data,n);
}
int ct_hush_latency(void* h) { return h?static_cast<Engine*>(h)->size:0; }
void ct_hush_reset(void* h) { if(h && static_cast<Engine*>(h)->channels) static_cast<Engine*>(h)->reset(); }
float ct_hush_meter(void* h,int i) { return h && i>=0 && i<3 ? static_cast<Engine*>(h)->meter[i].load() : -120; }
