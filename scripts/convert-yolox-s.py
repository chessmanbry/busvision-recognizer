"""Rebuild FP16 native models locally from the pinned official ONNX export."""
from pathlib import Path
import hashlib, os, subprocess, sys
import numpy as np
import onnx
import onnxruntime as ort
import torch
import torch.nn.functional as F
import coremltools as ct
import ncnn
from PIL import Image

root = Path(__file__).resolve().parents[1]
src = Path(sys.argv[1]).resolve()
assert hashlib.sha256(src.read_bytes()).hexdigest() == 'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063'
graph = onnx.load(src)
size = 320
graph.graph.input[0].type.tensor_type.shape.dim[2].dim_value = size
graph.graph.input[0].type.tensor_type.shape.dim[3].dim_value = size
graph.graph.output[0].type.tensor_type.shape.dim[1].dim_value = 2100
del graph.graph.value_info[:]
torch.set_num_threads(2)

# This export uses a small fixed ONNX operator set. Read weights directly,
# avoid pickle and reject different networks before conversion.
class Detector(torch.nn.Module):
    def __init__(self):
        super().__init__()
        # pnnx cannot lower the stride-2 Slice nodes in the original Focus.
        # Exact 2x2 one-hot filters copy the same four BGR subgrids.
        focus = torch.zeros(12,3,2,2)
        for i in range(12):
            focus[i,i%3,(i//3)%2,i//6] = 1
        self.register_buffer('focus',focus)
        self.constants = {}
        for t in graph.graph.initializer:
            array = onnx.numpy_helper.to_array(t).copy()
            if array.dtype == np.int64:
                self.constants[t.name] = array.tolist()
            else:
                self.register_buffer('w'+t.name, torch.from_numpy(array))

    def forward(self, images):
        values = {'images':images, **self.constants}
        for name, value in self.named_buffers():
            values[name[1:]] = value
        assert graph.graph.node[8].output[0] == '503'
        values['503'] = F.conv2d(images,self.focus,stride=2)
        for node in graph.graph.node[9:]:
            args = [values[key] for key in node.input]
            x, op = args[0], node.op_type
            a = {attr.name:onnx.helper.get_attribute_value(attr) for attr in node.attribute}
            if op == 'Conv':
                y = F.conv2d(x,args[1],args[2],stride=a['strides'],padding=a['pads'][:2],groups=a['group'])
            elif op == 'Sigmoid': y = x.sigmoid()
            elif op == 'Mul': y = x * args[1]
            elif op == 'Add': y = x + args[1]
            elif op == 'Concat': y = torch.cat(args, dim=a['axis'])
            elif op == 'MaxPool':
                y = F.max_pool2d(x,a['kernel_shape'],a['strides'],a['pads'][:2])
            elif op == 'Resize': y = F.interpolate(x,scale_factor=2.,mode='nearest')
            elif op == 'Reshape': y = x.reshape(args[1])
            elif op == 'Transpose': y = x.permute(a['perm'])
            else: raise ValueError(op)
            values[node.output[0]] = y
        return values['output'].contiguous()

out = Path(sys.argv[2]).resolve()
out.mkdir(exist_ok=True,parents=True)
os.chdir(out)
im = Image.open(root/'test-assets/public-buses/route-208.jpg').convert('RGB')
im.thumbnail((size,size))
image = Image.new('RGB',(size,size),(114,114,114))
image.paste(im,(0,0))
sample = np.array(image,dtype=np.float32)[:,:,::-1].transpose(2,0,1).copy()[None]
reference = ort.InferenceSession(graph.SerializeToString(),providers=['CPUExecutionProvider']).run(None,{'images':sample})[0]
with torch.no_grad():
    model = Detector().eval()
    inputs = torch.from_numpy(sample)
    trace = torch.jit.trace(model,inputs,check_trace=False)
    output = trace(inputs).numpy()
    assert output.shape == (1,2100,85)
    np.testing.assert_allclose(output,reference,atol=2e-4,rtol=2e-4)
    print('ONNX vs trace maximum absolute delta',np.abs(output-reference).max())
    trace.save('s.pt')
    subprocess.run([str(Path(sys.executable).parent/'pnnx'),'s.pt','inputshape=[1,3,320,320]','fp16=1',
                    'ncnnparam=s.param','ncnnbin=s.bin'],check=True)
    with ncnn.Net() as net:
        assert net.load_param('s.param') == 0 and net.load_model('s.bin') == 0
        with net.create_extractor() as ex:
            assert ex.input('in0', ncnn.Mat(sample[0]).clone()) == 0
            status, result = ex.extract('out0')
            assert status == 0
            mobile = np.array(result)[None]
            assert mobile.shape == reference.shape
    core = ct.convert(trace,convert_to='mlprogram',minimum_deployment_target=ct.target.iOS16,
        inputs=[ct.ImageType(name='image',shape=sample.shape,color_layout=ct.colorlayout.BGR)],
        outputs=[ct.TensorType(name='predictions',dtype=np.float32)],
        compute_precision=ct.precision.FLOAT16)
    core.author = 'BusVision / Megvii YOLOX'
    core.license = 'Apache-2.0'
    core.save('YOLOXS.mlpackage')
    actual = core.predict({'image':image})['predictions']
    for arr in [reference,mobile,actual]:
        scores=arr[0,:,4]*arr[0,:,10]
        print('bus',scores.argmax(),float(scores.max()))
        ref_scores = reference[0,:,4]*reference[0,:,10]
        assert np.max(np.abs(ref_scores-scores)) < .05
        assert scores.max()>.7 and np.isfinite(arr).all()
