import pickle,os
from google.protobuf import descriptor_pb2 as D
fds=pickle.load(open('fds.pkl','rb'))
T=D.FieldDescriptorProto
TYPES={T.TYPE_DOUBLE:'double',T.TYPE_FLOAT:'float',T.TYPE_INT64:'int64',T.TYPE_UINT64:'uint64',T.TYPE_INT32:'int32',T.TYPE_FIXED64:'fixed64',T.TYPE_FIXED32:'fixed32',T.TYPE_BOOL:'bool',T.TYPE_STRING:'string',T.TYPE_BYTES:'bytes',T.TYPE_UINT32:'uint32',T.TYPE_SFIXED32:'sfixed32',T.TYPE_SFIXED64:'sfixed64',T.TYPE_SINT32:'sint32',T.TYPE_SINT64:'sint64'}
LAB={T.LABEL_OPTIONAL:'optional',T.LABEL_REQUIRED:'required',T.LABEL_REPEATED:'repeated'}
def enum(e,ind):
    s=f"{ind}enum {e.name} {{\n"
    if e.options.allow_alias: s+=f"{ind}  option allow_alias = true;\n"
    for v in e.value: s+=f"{ind}  {v.name} = {v.number};\n"
    return s+f"{ind}}}\n"
def msg(m,ind):
    s=f"{ind}message {m.name} {{\n"
    for e in m.enum_type: s+=enum(e,ind+'  ')
    for n in m.nested_type: s+=msg(n,ind+'  ')
    oneofs={}
    for f in m.field:
        if f.HasField('oneof_index'): oneofs.setdefault(f.oneof_index,[]).append(f)
    def fl(f,lab=True):
        t=TYPES.get(f.type) or f.type_name
        d=''
        if f.HasField('default_value'):
            dv=f.default_value
            if f.type==T.TYPE_STRING: dv='"%s"'%dv
            d=f' [default = {dv}]'
        return (LAB[f.label]+' ' if lab else '')+f"{t} {f.name} = {f.number}{d};"
    done=set()
    for f in m.field:
        if f.HasField('oneof_index'):
            i=f.oneof_index
            if i in done: continue
            done.add(i)
            s+=f"{ind}  oneof {m.oneof_decl[i].name} {{\n"
            for g in oneofs[i]: s+=f"{ind}    {fl(g,False)}\n"
            s+=f"{ind}  }}\n"
        else: s+=f"{ind}  {fl(f)}\n"
    return s+f"{ind}}}\n"
os.makedirs('protos/wear',exist_ok=True); os.makedirs('protos/sa_wear',exist_ok=True)
for k,b in fds.items():
    fd=D.FileDescriptorProto(); fd.ParseFromString(b)
    sub='sa_wear' if fd.package=='SA' else 'wear'
    s='syntax = "proto2";\n'
    if fd.package: s+=f'package {fd.package};\n'
    for d in fd.dependency:
        if d!='nanopb.proto': s+=f'import "{d}";\n'
    s+='\n'
    for e in fd.enum_type: s+=enum(e,'')
    for m in fd.message_type: s+=msg(m,'')
    open(f'protos/{sub}/{fd.name}','w').write(s)
print(os.listdir('protos/wear'))
