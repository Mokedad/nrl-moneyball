import json, moneyball_engine as m, role_tracker as rt, archetypes as ar, coach_eye as ce, health as H, matchups as MU
from collections import defaultdict
from collections import Counter
P=json.load(open('data/2026/players_2027.json'))
g,_=m.read_feed('data/2026/raw_2026.csv'); tl,_=rt.run(g); av=ar.stat_averages(g)
TEAM={('Terrel. May' if k=='Terrell May' else k):v for k,v in json.load(open('data/2026/teams_2026.json')).items()}
share=ce.team_kick_share(g,TEAM)
byp=defaultdict(list)
for x in g: byp[x['name']].append(x)
for v in byp.values(): v.sort(key=lambda x:x['round'])
DISPLAY={"Terrel. May":"Terrell May"}
keep=['player_id','positions','tier_group','current_price','price_change','matches','avg_mins','mins_3g','avg_score','avg_3g','base_score','base_pct','ppm','break_even','cash_spread','floor_tier','trade_signal','casualty_status','min_5g']
SPLIT=json.load(open('data/2026/position_split_2026.json'))
NOW_ROUND=27   # the mock shows the 2026 final round; 2027 uses the live round
_g,FX,_team,POS_OF,OPP=MU.load(); MT=MU.conceded(_g,_team,POS_OF,OPP)
import os, re, unicodedata
_names=json.load(open(os.path.join(os.path.dirname(__file__),'..','data','2026','full_names.json')))
_moves=json.load(open(os.path.join(os.path.dirname(__file__),'..','data','2027','moves_2027.json')))
_norm=lambda x: re.sub(r"[^a-z]","",unicodedata.normalize('NFKD',x).lower())
_mv={_norm(m['player']):m for m in _moves['moves']}
from collections import Counter as _C
_shortcount=_C(q['name'] for q in P)
_mv_short={}
for m in _moves['moves']:
    parts=m['player'].split()
    _mv_short.setdefault(_norm(parts[0][0]+parts[-1]),[]).append(m)
def move_for(p):
    n=_names.get(str(p['player_id']))
    if n and n.get('full_name'):
        return _mv.get(_norm(n['full_name']))
    if n and len(n.get('aka') or [])>1: return None   # two real players share this name (e.g. Joash/Josh Papalii)
    # no full name on file: fall back to "J. Smith" only when that short name is unique on both sides
    if _shortcount[p['name']]==1:
        c=_mv_short.get(_norm(p['name'].replace('.','')))
        if c and len(c)==1: return c[0]
    return None
out=[]
for p in P:
    a=(tl.get(p['name']) or [None])[-1]
    sym,n1,n2,note=ar.classify(p,a,av.get(p['name'],{}))
    mv=move_for(p)
    moved=mv['to'] if mv and not mv['leaves_nrl'] else None
    e=ce.player_eye(p['name'],byp.get(p['name'],[]),p['positions'],share,
                    team_now=moved,team_before=TEAM.get(p['name']) if moved else None)
    call=ce.coach_call(e) if p['casualty_status']=='FIT' else None
    kind=call[4] if call else None
    # priority: injury > drop-risk siren > trust siren > ticking clock > new club >
    #           hold nerve > rising minutes > cash rocket > livewire > kick/yardage floor > brick wall
    if p['casualty_status']=='FIT' and sym!='SIREN':
        if kind=='trust' or (sym!='TICKING CLOCK' and kind in('nerve','rising')) or (kind=='newclub' and sym is None) \
           or (sym in(None,'BRICK WALL') and kind in('kick','yardage')):
            sym,n1,n2,note=call[:4]
    d_team=moved or TEAM.get(p['name'])
    d={kk:p[kk] for kk in keep}; d['name']=DISPLAY.get(p['name'],p['name']); d['cap']=p.get('captain_rank'); d['team']=d_team; d['coach_call']=kind
    if mv: d['move']={'from':mv['from'],'to':mv['to'],'dest':mv['destination'],'leaves':mv['leaves_nrl']}
    _opt=next((o for o in _moves.get('options',[]) if _names.get(str(p['player_id']),{}).get('full_name')==o['player']),None)
    if _opt: d['option']=_opt['type']
    if mv and mv['leaves_nrl']:
        sym,n1,n2,note=None,'','',f"Leaving the NRL ({mv['destination']}). Not available in 2027."
        d['trade_signal']='LEAVING NRL'; d['cap']=None
    sp=SPLIT.get(p['name'])
    if sp:
        a,b=sp['positions']
        d['dpp']={'note':sp['note'],'shown':sp['shown'],
                  'rows':[dict(pos=x,**{k:sp['split'][x].get(k) for k in ('games','avg','mins','run_m','kick_m','tck')}) for x in (a,b)]}
        if sym=='ROCKET' and sp['shown'] and note.startswith('Averaging'):
            note=note.split('. ')[0]+'. '+sp['note']
    hl=H.health_line(H.parse_status(p['casualty_status']),NOW_ROUND)
    call_h=H.engine_call(hl,p)
    d['health']={'status':hl['status'],'line':hl['line'],'call':call_h[0] if call_h else None,'why':call_h[1] if call_h else None}
    pos=POS_OF.get(p['name']); team_now=TEAM.get(p['name'])
    d['matchup']=MU.player_matchup(p['name'],team_now,pos,NOW_ROUND,OPP,MT) if pos and team_now else None
    a=av.get(p['name'],{})
    d['pg']={'tck':round(a.get('TCK',0),1),'run_m':round(a.get('MG',0)),'kick_m':round(a.get('KM',0)),
             'mt':round(a.get('MT',0),1),'err':round(a.get('ER',0)+a.get('PC',0),1),'lb':round(a.get('LB',0),2),'t':round(a.get('T',0),2)} if a else None
    d.update(sym=sym,n1=n1,n2=n2,note=note)
    # split the spec's AVOID / TRAP into what it actually means
    if p['trade_signal']=='AVOID / TRAP' and d['trade_signal']!='LEAVING NRL':
        d['trade_signal']='OVERPRICED · WAIT' if p['cash_spread']<-8 and p['base_pct']>=0.65 else 'TRAP'
    d['h']=[[r['round'],r['pts'],int(r['mp']),r['base_score'],1 if r.get('stats_trusted') else 0] for r in p['round_history']]
    out.append(d)
_caps=sorted([d for d in out if d.get('cap')],key=lambda d:d['cap'])
for i,d in enumerate(_caps,1): d['cap']=i   # re-rank after removing leavers
for d in out:
    n=_names.get(str(d['player_id']))
    if n: d['full_name'],d['aka']=n['full_name'],n['aka']
# Fill positions/clubs the feed left as UNK, from the 2026 opening price list (data/2026/position_fixes_2026.json)
_fx=json.load(open(os.path.join(os.path.dirname(__file__),'..','data','2026','position_fixes_2026.json')))['players']
_fx_short={}
for _n,_v in _fx.items():
    _fx_short.setdefault(_n.split()[0][0]+'. '+_n.split()[-1],[]).append((_n,_v))
_fixed=0
for d in out:
    if 'UNK' not in d['positions']: continue
    hit=None
    if d.get('full_name') and d['full_name'] in _fx: hit=(d['full_name'],_fx[d['full_name']])
    elif not d.get('full_name') and _shortcount[d['name']]==1 and len(_fx_short.get(d['name'],[]))==1: hit=_fx_short[d['name']][0]
    if not hit: continue
    d['positions']=hit[1]['positions']; d.setdefault('full_name',hit[0]); d['full_name']=d.get('full_name') or hit[0]
    if not d.get('team'): d['team']=hit[1]['team_2026']
    _fixed+=1
print('positions filled for',_fixed,'UNK players')
_before=len(out)
out=[d for d in out if not (d.get('move') or {}).get('leaves')]   # players leaving the NRL are dropped from the app
print('dropped',_before-len(out),'players leaving the NRL')
json.dump(out,open('/home/claude/data/players_2027_app.json','w'),separators=(',',':'))
rounds={r:[MU.game_card(a,b,MT) for a,b in g] for r,g in FX.items()}
_b27=json.load(open(os.path.join(os.path.dirname(__file__),'..','data','2027','byes_2027.json')))
_fx27=json.load(open(os.path.join(os.path.dirname(__file__),'..','data','2027','fixtures_2027.json')))
rounds27={str(r['round']):[MU.game_card(m['home_code'],m['away_code'],MT) for m in r['matches']] for r in _fx27['rounds']}
byes_by_round27={str(r['round']):r['byes'] for r in _fx27['rounds']}
# points each club gave up to each position in 2026, above or below normal (engine/matchups.py): the app's estimates use it
_con=json.load(open(os.path.join(os.path.dirname(__file__),'..','data','2026','matchups_2026.json')))
conceded={k:v['delta'] for k,v in _con.items()}
dates27={str(r['round']):r['dates'].split(' to ') for r in _fx27['rounds']}
json.dump({'round':NOW_ROUND,'season':2026,'games':rounds[str(NOW_ROUND)],'rounds':rounds,
           'rounds2027':rounds27,'byeTeams2027':byes_by_round27,'byes2027':_b27['byes'],'games2027':_b27['games_per_round'],
           'dates2027':dates27,'conceded':conceded},open('/home/claude/data/matchups_app.json','w'),separators=(',',':'))
print(Counter(d['sym'] for d in out))
for s in ['BRICK WALL','ROCKET','LIVEWIRE','TICKING CLOCK','SIREN']:
    L=[d for d in out if d['sym']==s and d['casualty_status']=='FIT']; L.sort(key=lambda d:-d['avg_score'])
    for d in L[:2]: print(s,'|',d['name'],d['n1'],d['n2'],'|',d['note'])
for n in ['D. Young','P. Haas',"H. Olakau'atu",'Terrell May']:
    d=[x for x in out if x['name']==n][0]; print(n,d['sym'],d['trade_signal'],d['floor_tier'],d['base_pct'],d['avg_score'],d['casualty_status'])
